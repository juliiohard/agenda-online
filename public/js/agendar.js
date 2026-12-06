import { $, api, brl, cap, dur, esc, longDate, monShort, toMin, toast, wdShort, whatsapp } from "./common.js";
import { bindCopy, paymentHtml } from "./pagamento.js";

const slug = decodeURIComponent(location.pathname.split("/")[2] || "");
const MINE_KEY = "agenda-reservas";
const state = { biz: null, svc: null, days: [], date: null, time: null, loading: false };

const svc = () => state.biz?.services.find((s) => s.id === state.svc);

function readMine() {
  try { return JSON.parse(localStorage.getItem(MINE_KEY) || "[]"); } catch { return []; }
}
function saveMine(list) {
  try { localStorage.setItem(MINE_KEY, JSON.stringify(list.slice(-20))); } catch { /* sem armazenamento */ }
}

async function start() {
  try {
    state.biz = await api("GET", `/public/b/${encodeURIComponent(slug)}`);
  } catch (e) {
    $("bizName").textContent = e.status === 404 ? "Agenda não encontrada" : "Não foi possível carregar";
    $("status").textContent = e.status === 404 ? "Confira o link com o estabelecimento." : e.message;
    return;
  }
  document.title = `Agendar · ${state.biz.name}`;
  $("bizName").textContent = state.biz.name;
  $("bizTag").textContent = [state.biz.tagline, state.biz.phone].filter(Boolean).join(" · ");
  if (state.biz.available === false) {
    const wa = whatsapp(state.biz.phone);
    $("status").innerHTML = `Os agendamentos online deste estabelecimento estão temporariamente indisponíveis.${wa ? ` <a href="${esc(wa)}" target="_blank" rel="noopener">Fale pelo WhatsApp</a>.` : ""}`;
    return;
  }
  $("main").hidden = false;
  renderRules();
  bindCopy($("doneBox"));
  state.svc = state.biz.services[0]?.id ?? null;
  renderServices();
  renderMine();
  await loadAvailability();
}

async function loadAvailability() {
  if (!state.svc) { render(); return; }
  state.loading = true;
  render();
  try {
    state.days = await api("GET", `/public/b/${encodeURIComponent(slug)}/availability?serviceId=${state.svc}`);
    $("status").textContent = "";
  } catch (e) {
    state.days = [];
    $("status").textContent = e.message;
  }
  state.loading = false;
  const hasFree = (d) => d.slots.some((s) => s.ok);
  if (!state.days.some((d) => d.date === state.date && hasFree(d))) state.date = state.days.find(hasFree)?.date ?? null;
  const day = state.days.find((d) => d.date === state.date);
  if (!day?.slots.some((s) => s.time === state.time && s.ok)) state.time = null;
  render();
}

const depositOf = (s) => (state.biz.deposit && s?.price ? Math.round(s.price * state.biz.deposit.percent) / 100 : 0);
const hoursText = (h) => (h % 24 === 0 && h >= 24 ? `${h / 24} dia${h === 24 ? "" : "s"}` : `${h} hora${h === 1 ? "" : "s"}`);

function renderRules() {
  const b = state.biz;
  const lines = [];
  if (b.deposit) lines.push(`<p><b>Sinal de ${esc(b.deposit.percent)}% via Pix</b> para confirmar o horário, pago logo após agendar. Ele é descontado do valor no dia.</p>`);
  lines.push(`<p>${b.cancelNoticeHours ? `Cancelamento pelo link até ${esc(hoursText(b.cancelNoticeHours))} antes do horário.` : "Cancelamento pelo link até o horário marcado."}${b.reminderTime ? ` Você recebe um lembrete no WhatsApp na véspera, às ${esc(b.reminderTime)}.` : ""}</p>`);
  if (b.policy) lines.push(`<p class="mut"></p>`);
  $("rules").innerHTML = lines.join("");
  if (b.policy) $("rules").lastElementChild.textContent = b.policy;
  $("rules").hidden = false;
}

function renderServices() {
  const list = state.biz.services;
  $("svcList").innerHTML = list.length
    ? list.map((s) => `<button type="button" class="opt" data-svc="${s.id}" aria-pressed="${s.id === state.svc}"><b>${esc(s.name)}</b><span>${esc(dur(s.duration))}${s.price ? " · " + esc(brl(s.price)) : ""}</span></button>`).join("")
    : `<div class="empty">Nenhum serviço disponível no momento.</div>`;
}

function render() {
  for (const b of $("svcList").querySelectorAll("[data-svc]")) b.setAttribute("aria-pressed", String(Number(b.dataset.svc) === state.svc));
  const today = state.biz.today;
  $("dayList").innerHTML = state.loading && !state.days.length
    ? `<div class="empty">Carregando horários…</div>`
    : state.days.map((d) => {
      const free = d.slots.some((s) => s.ok);
      return `<button type="button" class="opt day" data-day="${esc(d.date)}" aria-pressed="${d.date === state.date}" ${free ? "" : "disabled"} aria-label="${esc(longDate(d.date))}${free ? "" : ", sem horários"}"><small>${d.date === today ? "hoje" : esc(wdShort(d.date))}</small><b>${Number(d.date.slice(8))}</b><small>${esc(monShort(d.date))}</small></button>`;
    }).join("");

  const day = state.days.find((d) => d.date === state.date);
  const groups = [["Manhã", 0, 720], ["Tarde", 720, 1080], ["Noite", 1080, 1440]]
    .map(([name, a, b]) => [name, (day?.slots || []).filter((s) => toMin(s.time) >= a && toMin(s.time) < b)])
    .filter(([, l]) => l.length);
  $("slotList").innerHTML = state.loading ? `<div class="empty">Carregando horários…</div>`
    : groups.length ? groups.map(([name, l]) => `<div class="slotg"><h4>${name}</h4><div class="slots">${l.map((s) => `<button type="button" class="opt slot" data-time="${esc(s.time)}" aria-pressed="${s.time === state.time}" ${s.ok ? "" : `disabled aria-label="${esc(s.time)} ocupado"`}>${esc(s.time)}</button>`).join("")}</div></div>`).join("")
      : `<div class="empty">${state.svc ? "Sem horários livres nos próximos dias." : "Escolha um serviço."}</div>`;

  const s = svc();
  $("tkTime").textContent = state.time || "--:--";
  $("tkDate").firstElementChild.textContent = state.date ? cap(longDate(state.date)) : "Escolha dia e hora";
  $("tkSvc").textContent = s?.name || "—";
  $("tkDur").textContent = s ? dur(s.duration) : "—";
  $("tkPrice").textContent = s ? (s.price ? brl(s.price) : "A combinar") : "—";
  const dep = depositOf(s);
  $("tkDepL").hidden = $("tkDep").hidden = !dep;
  $("tkDep").textContent = brl(dep);
  $("bConfirm").textContent = dep ? "Reservar e pagar o sinal" : "Confirmar agendamento";
  $("bConfirm").disabled = !(s && state.date && state.time);
}

function renderMine() {
  const today = state.biz.today;
  const list = readMine().filter((m) => m.slug === slug && m.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  $("mineBox").hidden = !list.length;
  $("mineList").innerHTML = list.map((m) => `<li><div class="t">${esc(m.time)}</div><div class="appt"><div><b>${esc(cap(longDate(m.date)))}</b><span>${esc(m.serviceName)}</span></div><a class="btn2" href="/reserva/${encodeURIComponent(m.token)}">Ver ou cancelar</a></div></li>`).join("");
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.svc) { state.svc = Number(b.dataset.svc); state.time = null; $("doneBox").hidden = true; loadAvailability(); }
  else if (b.dataset.day) { state.date = b.dataset.day; state.time = null; render(); }
  else if (b.dataset.time) { state.time = b.dataset.time; render(); }
});

$("fBook").addEventListener("submit", async (e) => {
  e.preventDefault();
  const s = svc();
  const err = $("bookErr");
  err.textContent = "";
  if (!s || !state.date || !state.time) return toast("Escolha serviço, dia e horário.");
  const name = $("cName").value.trim();
  const phone = $("cPhone").value.trim();
  if (name.length < 2) { err.textContent = "Informe seu nome."; return $("cName").focus(); }
  if (phone.replace(/\D/g, "").length < 10) { err.textContent = "Informe seu WhatsApp com DDD."; return $("cPhone").focus(); }
  $("bConfirm").disabled = true;
  try {
    const r = await api("POST", `/public/b/${encodeURIComponent(slug)}/bookings`, {
      serviceId: s.id, date: state.date, time: state.time, name, phone, email: $("cEmail").value.trim(), note: $("cNote").value.trim(),
    });
    saveMine([...readMine(), { slug, token: r.token, date: r.date, time: r.time, serviceName: r.serviceName }]);
    const link = `${location.origin}/reserva/${encodeURIComponent(r.token)}`;
    const pending = r.status === "pending";
    $("doneBox").innerHTML = `<h2>${pending ? "Horário reservado: falta o sinal" : "Agendamento confirmado"}</h2><p>${esc(r.serviceName)}, ${esc(longDate(r.date))} às <b>${esc(r.time)}</b>. ${pending ? "" : `Até lá, ${esc(name.split(" ")[0])}!`}</p>${pending ? paymentHtml(r, link) : `<p class="small">Guarde este link para ver ou cancelar: <a href="${esc(link)}">${esc(link)}</a></p>`}`;
    $("doneBox").hidden = false;
    $("cNote").value = "";
    state.time = null;
    renderMine();
    scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    await loadAvailability();
  } catch (ex) {
    err.textContent = ex.message;
    if (ex.status === 409) { state.time = null; await loadAvailability(); }
    render();
  }
});

start();
