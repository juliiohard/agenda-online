import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const brl = (cents) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pending = (label) => `<mark class="blank">[${label}]</mark>`;

/** Valores que as páginas HTML podem usar como {{chave}}. Tudo já vem escapado. */
export function brandValues() {
  const b = config.brand;
  const p = config.plan;
  const wa = b.supportWhatsapp.replace(/\D/g, "");
  const support = [
    b.supportEmail && `<a href="mailto:${esc(b.supportEmail)}">${esc(b.supportEmail)}</a>`,
    wa && `<a href="https://wa.me/${wa.length <= 11 ? "55" + wa : wa}" target="_blank" rel="noopener">WhatsApp</a>`,
    b.instagram && `<a href="https://instagram.com/${esc(b.instagram.replace(/^@/, ""))}" target="_blank" rel="noopener">@${esc(b.instagram.replace(/^@/, ""))}</a>`,
  ].filter(Boolean).join(" · ");
  return {
    "brand.name": esc(b.name),
    "brand.support": support || pending("contato de suporte: defina SUPPORT_EMAIL"),
    "brand.supportEmail": b.supportEmail ? esc(b.supportEmail) : pending("e-mail de contato: defina SUPPORT_EMAIL"),
    "legal.name": b.legalName ? esc(b.legalName) : pending("nome ou razão social: defina LEGAL_NAME"),
    "legal.document": b.legalDocument ? esc(b.legalDocument) : pending("CPF ou CNPJ: defina LEGAL_DOCUMENT"),
    "legal.city": b.legalCity ? esc(b.legalCity) : pending("cidade/UF: defina LEGAL_CITY"),
    "plan.name": esc(p.name),
    "plan.price": esc(brl(p.priceCents)),
    "plan.trialDays": String(p.trialDays),
    "plan.graceDays": String(p.graceDays),
    year: String(new Date().getFullYear()),
  };
}

export function renderTemplate(html, values = brandValues()) {
  return html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, key) => (key in values ? values[key] : m));
}

/** Middleware que entrega uma página de public/ com a marca aplicada. */
export function pageRenderer(publicDir) {
  const cache = new Map();
  return (name, status = 200) => (_req, res) => {
    let html = config.isProduction ? cache.get(name) : null;
    if (!html) {
      html = renderTemplate(fs.readFileSync(path.join(publicDir, name), "utf8"));
      if (config.isProduction) cache.set(name, html);
    }
    res.status(status).type("html").send(html);
  };
}

// ---------- cores ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));

/** CSS com as cores da marca (servido em /brand.css, depois do app.css). */
export function brandCss() {
  const { color, accent } = config.brand;
  return `:root{--blue:light-dark(${color},${mix(color, "#ffffff", 0.35)});--band:light-dark(${color},${mix(color, "#000000", 0.55)});--coral:${accent};--coral-ink:light-dark(${mix(accent, "#000000", 0.2)},${mix(accent, "#ffffff", 0.2)});--soft:light-dark(${mix(color, "#ffffff", 0.92)},${mix(color, "#000000", 0.78)})}\n`;
}
