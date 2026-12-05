import { $, api, armed, brl, cap, dur, longDate, toast } from "./common.js";

const token = decodeURIComponent(location.pathname.split("/")[2] || "");

function show(b) {
  $("status").textContent = "";
  $("card").hidden = false;
  $("bizName").textContent = b.business.name;
  $("bizTag").textContent = b.business.phone || "";
  document.title = `Meu agendamento · ${b.business.name}`;
  const cancelled = b.status === "cancelled";
  $("tkState").textContent = cancelled ? "Cancelado" : "Confirmado";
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
