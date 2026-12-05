import { $, api, armed, brl, cap, dur, longDate, toast } from "./common.js";
import { bindCopy, paymentHtml } from "./pagamento.js";

const STATE = { pending: "Aguardando sinal", confirmed: "Confirmado", cancelled: "Cancelado", expired: "Prazo do sinal vencido: horário liberado" };
bindCopy($("payBox"));

const token = decodeURIComponent(location.pathname.split("/")[2] || "");

function show(b) {
  $("status").textContent = "";
  $("card").hidden = false;
  $("bizName").textContent = b.business.name;
  $("bizTag").textContent = b.business.phone || "";
  document.title = `Meu agendamento · ${b.business.name}`;
  const cancelled = b.status === "cancelled" || b.status === "expired";
  $("tkState").textContent = STATE[b.status] || b.status;
  $("payBox").innerHTML = paymentHtml(b, "");
  const h = b.business.cancelNoticeHours;
  const rules = [];
  if (b.payment?.paid) rules.push(`Sinal de ${brl(b.payment.amount)} recebido.`);
  if (b.status === "confirmed" || b.status === "pending") rules.push(h ? `Cancelamento por aqui até ${h} hora${h === 1 ? "" : "s"} antes do horário.` : "Cancelamento por aqui até o horário marcado.");
  if (b.business.policy) rules.push(b.business.policy);
  $("rules").replaceChildren(...rules.map((t) => Object.assign(document.createElement("p"), { textContent: t })));
  $("rules").hidden = !rules.length;
  $("tkTime").textContent = b.time;
  $("tkDate").textContent = cap(longDate(b.date));
  $("tkSvc").textContent = b.serviceName;
  $("tkDur").textContent = dur(b.duration);
  $("tkPrice").textContent = b.price ? brl(b.price) : "A combinar";
  $("tkName").textContent = b.clientName;
  $("bCancel").hidden = !b.canCancel;
  $("noCancel").hidden = b.canCancel || cancelled;
  $("again").href = `/b/${encodeURIComponent(b.business.slug)}`;
}

$("bCancel").addEventListener("click", async (e) => {
  if (!armed(e.currentTarget, "Toque de novo para cancelar")) return;
  e.currentTarget.disabled = true;
  try {
    show(await api("POST", `/public/bookings/${encodeURIComponent(token)}/cancel`, {}));
    toast("Agendamento cancelado.");
  } catch (ex) {
    toast(ex.message);
    e.currentTarget.disabled = false;
  }
});

api("GET", `/public/bookings/${encodeURIComponent(token)}`)
  .then(show)
  .catch((e) => { $("status").textContent = e.status === 404 ? "Agendamento não encontrado. Confira o link." : e.message; });
