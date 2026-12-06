// Funções compartilhadas pelas páginas.

export const $ = (id) => document.getElementById(id);

/** Escapa texto antes de juntar em HTML. Todo dado vindo do servidor passa por aqui. */
export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export class ApiError extends Error {
  constructor(message, status, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function api(method, path, body) {
  // O servidor exige JSON em todo POST (proteção contra CSRF).
  if (method === "POST" && body === undefined) body = {};
  let res;
  try {
    res = await fetch("/api" + path, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Sem conexão com o servidor. Verifique a internet.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "Algo deu errado.", res.status, data.field);
  return data;
}

const pad = (n) => String(n).padStart(2, "0");
/** "AAAA-MM-DD" → Date local ao meio-dia (evita surpresas de fuso). */
export const pd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); };
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const toMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
export const toHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const wdShort = (s) => pd(s).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
export const monShort = (s) => pd(s).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
export const longDate = (s) => pd(s).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? " " + (m % 60) : ""}` : `${m} min`);

/** Link do WhatsApp (só números; acrescenta 55 a números brasileiros sem DDI). */
export function whatsapp(phone) {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return "";
  if (d.length <= 11) d = "55" + d;
  return "https://wa.me/" + d;
}

export function toast(msg) {
  let t = $("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.className = "toast";
    t.setAttribute("role", "status");
    document.body.append(t);
  }
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("on"), 3500);
}

/** Botão que pede um segundo clique para confirmar (sem usar confirm()). */
export function armed(button, label = "Confirmar") {
  if (button.dataset.armed === "1") return true;
  const original = button.textContent;
  button.dataset.armed = "1";
  button.textContent = label;
  setTimeout(() => {
    if (button.isConnected) { button.dataset.armed = ""; button.textContent = original; }
  }, 4000);
  return false;
}
