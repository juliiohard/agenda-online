import { brl, esc, toast } from "./common.js";

/** Horário-limite do sinal no fuso do negócio, ex.: "hoje às 15:40" ou "07/12 às 09:10". */
export function deadlineText(iso, tz) {
  const d = new Date(iso);
  const opt = { timeZone: tz };
  const day = d.toLocaleDateString("pt-BR", { ...opt, day: "2-digit", month: "2-digit" });
  const today = new Date().toLocaleDateString("pt-BR", { ...opt, day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString("pt-BR", { ...opt, hour: "2-digit", minute: "2-digit" });
  return day === today ? `hoje às ${time}` : `${day} às ${time}`;
}

const KEY_LABEL = { cpf: "CPF", cnpj: "CNPJ", telefone: "Telefone", email: "E-mail", aleatoria: "Chave aleatória" };

/** Bloco com o Pix do sinal. `booking` é a resposta pública do agendamento. */
export function paymentHtml(booking, manageLink) {
  const p = booking.payment;
  if (!p || booking.status !== "pending") return "";
  const biz = booking.business;
  const waText = `Olá! Segue o comprovante do sinal (${brl(p.amount)}) do meu agendamento de ${booking.serviceName} em ${booking.date.split("-").reverse().join("/")} às ${booking.time}. Nome: ${booking.clientName}.`;
  const digits = String(biz.phone || "").replace(/\D/g, "");
  const wa = digits.length >= 10 ? `https://wa.me/${digits.length <= 11 ? "55" + digits : digits}?text=${encodeURIComponent(waText)}` : "";
  return `
    <div class="pix">
      <h3>Pague o sinal de ${esc(brl(p.amount))} para garantir o horário</h3>
      <p>O horário fica reservado até <b>${esc(deadlineText(p.expiresAt, biz.timezone))}</b>. Sem o pagamento, ele é liberado para outra pessoa. O sinal (${esc(p.percent)}%) é descontado do valor no dia.</p>
      <label for="pixCode">Pix copia e cola</label>
      <textarea id="pixCode" readonly rows="3">${esc(p.pixCode)}</textarea>
      <div class="pixbtns">
        <button type="button" class="btn" data-copy="pixCode">Copiar código Pix</button>
        ${wa ? `<a class="btn2" href="${esc(wa)}" target="_blank" rel="noopener">Enviar comprovante no WhatsApp</a>` : ""}
      </div>
      <p class="small mut">Ou pague pela chave ${esc(KEY_LABEL[p.pixKeyType] || "Pix")}: <b class="key">${esc(p.pixKey)}</b> (${esc(p.pixName)}). No app do banco, escolha Pix › Pix copia e cola e cole o código.${manageLink ? ` Acompanhe em <a href="${esc(manageLink)}">${esc(manageLink)}</a>.` : ""}</p>
    </div>`;
}

/** Liga os botões "Copiar" dentro de um elemento. */
export function bindCopy(root) {
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    const el = document.getElementById(b.dataset.copy);
    try {
      await navigator.clipboard.writeText(el.value || el.textContent);
      toast("Código Pix copiado. Cole no app do seu banco.");
    } catch {
      el.select?.();
      toast("Selecione o código e copie manualmente.");
    }
  });
}
