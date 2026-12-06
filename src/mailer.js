import nodemailer from "nodemailer";
import { config } from "./config.js";

/** Envio de e-mail por SMTP. Sem SMTP configurado devolve null. */
export function createMailer(smtp = config.smtp) {
  if (!smtp.host || !smtp.from) return null;
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
  });
  return {
    send: ({ to, subject, text, html }) =>
      transport.sendMail({ from: `${config.brand.name} <${smtp.from}>`, to, subject, text, html }),
  };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function resetEmail(name, link) {
  const brand = config.brand.name;
  const text = `Olá, ${name}!\n\nRecebemos um pedido para redefinir a senha da sua conta no ${brand}.\nPara criar uma senha nova, abra o link abaixo (vale por 1 hora):\n\n${link}\n\nSe não foi você, ignore este e-mail: sua senha continua a mesma.\n\n${brand}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#14131a;max-width:520px">
<p>Olá, ${escapeHtml(name)}!</p>
<p>Recebemos um pedido para redefinir a senha da sua conta no <b>${escapeHtml(brand)}</b>.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:${config.brand.accent};color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Criar senha nova</a></p>
<p style="color:#5b5d70;font-size:14px">O link vale por 1 hora. Se não foi você, ignore este e-mail: sua senha continua a mesma.</p></div>`;
  return { subject: `Redefinir senha · ${brand}`, text, html };
}
