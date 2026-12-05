import {
  $, addDays, api, armed, brl, cap, dur, esc, longDate, pd, toHHMM, toMin, toast, wdShort, whatsapp, ymd,
} from "./common.js";

const WD = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const TIMEZONES = ["America/Sao_Paulo", "America/Bahia", "America/Fortaleza", "America/Recife", "America/Belem", "America/Manaus",
  "America/Cuiaba", "America/Campo_Grande", "America/Porto_Velho", "America/Boa_Vista", "America/Rio_Branco", "America/Noronha", "Europe/Lisbon"];

const S = { user: null, biz: null, services: [], bookings: [], blocks: [], reminders: null, auto: false, weekStart: null, day: ymd(new Date()) };
const LIVE = ["confirmed", "pending"];
const blockOn = (d) => S.blocks.find((b) => b.from <= d && b.to >= d) || null;
const timeOf = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: S.biz.timezone, hour: "2-digit", minute: "2-digit" });
const today = () => ymd(new Date());
const mondayOf = (d) => addDays(d, -((pd(d).getDay() + 6) % 7));

// ---------- carregamento ----------
async function start() {
  try {
    const me = await api("GET", "/auth/me");
    S.user = me.user;
    S.biz = me.business;
    S.auto = me.remindersAutomatic;
  } catch (e) {
    if (e.status === 401) return location.replace("/#entrar");
    $("status").textContent = e.message;
    return;
  }
  S.services = await api("GET", "/services");
  S.weekStart = mondayOf(S.day);
  $("main").hidden = false;
  $("status").textContent = "";
  renderHeader();
  renderSettings();
  await Promise.all([loadBlocks(), loadReminders()]);
  await loadBookings();
}

async function loadBlocks() {
  try { S.blocks = await api("GET", "/blocks"); } catch (e) { toast(e.message); }
  renderBlocks();
}

async function loadReminders() {
  try { S.reminders = await api("GET", "/reminders"); } catch { S.reminders = null; }
  renderReminders();
}

async function loadBookings() {
  const end = addDays(S.weekStart, 6);
  const from = today() < S.weekStart ? today() : S.weekStart;
  const to = today() > end ? today() : end;
  try {
    S.bookings = await api("GET", `/bookings?from=${from}&to=${to}`);
  } catch (e) {
    if (e.status === 401) return location.replace("/#entrar");
    toast(e.message);
  }
  render();
}

// ---------- cabeçalho ----------
function renderHeader() {
  const link = `${location.origin}/b/${S.biz.slug}`;
  $("bizName").textContent = S.biz.name;
  $("who").textContent = `Olá, ${S.user.name.split(" ")[0]}`;
  $("pubLink").textContent = link;
  $("bOpen").href = link;
  const untouched = S.services.every((s) => !s.price) && S.services.some((s) => s.name.startsWith("Atendimento"));
  const noPix = S.biz.depositPercent > 0 && !S.biz.pixKey;
  $("setupHint").hidden = !untouched && !noPix;
  $("setupHint").innerHTML = untouched
    ? `<b>Primeiro passo:</b> abra <a href="#cfg" data-open-cfg>Configurações</a> e cadastre seus serviços, preços e horários${noPix ? " e a sua chave Pix para cobrar o sinal" : ""}. Depois copie o link acima e mande para as clientes.`
    : `<b>Falta a chave Pix:</b> o sinal de ${esc(S.biz.depositPercent)}% só é cobrado depois que você cadastrar a chave em <a href="#cfg" data-open-cfg>Configurações</a>. Até lá, os agendamentos entram confirmados direto.`;
}

// ---------- horários do dia ----------
function hoursOf(date) {
  if (blockOn(date)) return null;
  const h = S.biz.hours[String(pd(date).getDay())];
  return h ? [toMin(h[0]), toMin(h[1])] : null;
}
function capacity(date) {
  const h = hoursOf(date);
  if (!h) return 0;
  let m = h[1] - h[0];
  if (S.biz.lunch) m -= Math.max(0, Math.min(h[1], toMin(S.biz.lunch[1])) - Math.max(h[0], toMin(S.biz.lunch[0])));
  return Math.max(0, m);
}

function render() {
  const active = S.bookings.filter((b) => LIVE.includes(b.status));
  const week = [...Array(7)].map((_, i) => addDays(S.weekStart, i));
  const inWeek = active.filter((b) => week.includes(b.date));
  const capW = week.reduce((a, d) => a + capacity(d), 0);
  const usedW = inWeek.reduce((a, b) => a + b.duration, 0);
  const stats = [
    [active.filter((b) => b.date === today()).length, "atendimentos hoje"],
    [inWeek.length, "agendados na semana"],
    [brl(inWeek.reduce((a, b) => a + b.price, 0)), "receita prevista na semana"],
    [`${capW ? Math.round((usedW / capW) * 100) : 0}%`, "ocupação da semana"],
    [S.bookings.filter((b) => b.status === "pending" && b.date >= today()).length, "aguardando sinal"],
  ];
  $("stats").innerHTML = stats.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${l}</span></div>`).join("");

  const fmt = (d) => pd(d).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
  $("weekTitle").textContent = `${fmt(week[0])} a ${fmt(week[6])}`;
  $("week").innerHTML = week.map((d) => {
    const n = active.filter((b) => b.date === d).length;
    return `<button type="button" class="opt wd" data-day="${d}" aria-pressed="${d === S.day}"><small>${d === today() ? "hoje" : esc(wdShort(d))}</small><b>${pd(d).getDate()}</b><small>${blockOn(d) ? "bloqueado" : capacity(d) ? `${n} agend.` : "fechado"}</small><div class="meter"><i></i></div></button>`;
  }).join("");
  // A largura vai por JavaScript: a política de segurança bloqueia style="" no HTML.
  $("week").querySelectorAll(".wd").forEach((el, i) => {
    const d = week[i], c = capacity(d);
    const used = active.filter((b) => b.date === d).reduce((a, b) => a + b.duration, 0);
    el.querySelector(".meter i").style.width = `${c ? Math.min(100, Math.round((used / c) * 100)) : 0}%`;
  });

  renderDay();
  fillManual();
}

function renderDay() {
  const d = S.day;
  $("dayTitle").textContent = cap(longDate(d));
  const blk = blockOn(d);
  $("dayBlocked").hidden = !blk;
  if (blk) $("dayBlocked").textContent = `Dia bloqueado${blk.reason ? `: ${blk.reason}` : ""}. As clientes não conseguem agendar.`;
  const day = S.bookings.filter((b) => b.date === d).sort((a, b) => a.time.localeCompare(b.time) || LIVE.includes(b.status) - LIVE.includes(a.status));
  const confirmed = day.filter((b) => LIVE.includes(b.status));
  const h = hoursOf(d);
  if (!h && !day.length) { $("agenda").innerHTML = `<li><span></span><div class="empty">${blk ? "Sem atendimentos." : "Fechado neste dia."}</div></li>`; return; }

  const step = S.biz.step;
  const open = h ? h[0] : toMin(day[0].time);
  const close = h ? h[1] : Math.max(...day.map((b) => toMin(b.endTime)));
  const lunch = S.biz.lunch ? S.biz.lunch.map(toMin) : null;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const rows = [];
  const pending = [...day];
  let t = open;

  while (t < close || pending.length) {
    const starting = pending.filter((b) => toMin(b.time) < t + step);
    if (starting.length) {
      for (const b of starting) {
        pending.splice(pending.indexOf(b), 1);
        rows.push(apptRow(b));
        if (LIVE.includes(b.status)) t = Math.max(t, toMin(b.endTime));
      }
      t = open + Math.ceil((t - open) / step) * step;
      continue;
    }
    if (t >= close) break;
    if (lunch && t >= lunch[0] && t < lunch[1]) {
      rows.push(`<li><div class="t q">${toHHMM(t)}</div><div class="free">Pausa até ${esc(S.biz.lunch[1])}</div></li>`);
      t = open + Math.ceil((lunch[1] - open) / step) * step;
      continue;
    }
    const past = d < today() || (d === today() && t <= nowMin);
    const blocked = confirmed.some((b) => t < toMin(b.endTime) && t + step > toMin(b.time));
    if (!blocked) rows.push(`<li><div class="t q">${toHHMM(t)}</div><button type="button" class="free" data-new="${toHHMM(t)}">${past ? "Livre (já passou)" : "Livre · adicionar"}</button></li>`);
    t += step;
  }
  $("agenda").innerHTML = rows.join("") || `<li><span></span><div class="empty">Nada por aqui.</div></li>`;
}

function apptRow(b) {
  const wa = whatsapp(b.clientPhone);
  const meta = [b.serviceName, dur(b.duration), b.price ? brl(b.price) : "", b.createdBy === "owner" ? "lançado por você" : "pelo link"].filter(Boolean).join(" · ");
  const badge = {
    pending: `<span class="badge">Aguardando sinal de ${esc(brl(b.deposit))} até ${esc(timeOf(b.expiresAt))}</span>`,
    expired: `<span class="badge mute">Sinal não pago: horário liberado</span>`,
    cancelled: `<span class="badge mute">Cancelado</span>`,
    confirmed: b.depositPaidAt ? `<span class="badge ok">Sinal de ${esc(brl(b.deposit))} recebido</span>` : "",
  }[b.status] || "";
  const acts = [];
  if (b.status === "pending" || b.status === "expired") acts.push(`<button type="button" class="btn2" data-deposit="${b.id}">Sinal recebido</button>`);
  if (LIVE.includes(b.status)) acts.push(`<button type="button" class="btn2" data-cancel="${b.id}">Cancelar</button>`);
  const cls = b.status === "confirmed" ? "" : ` ${b.status}`;
  return `<li><div class="t">${esc(b.time)}</div><div class="appt${cls}"><div><b>${esc(b.clientName)}</b><span>${esc(meta)}</span>${b.note ? `<span>“${esc(b.note)}”</span>` : ""}<div>${badge}</div>${wa ? `<div><a href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp ${esc(b.clientPhone)}</a></div>` : ""}</div><div class="acts">${acts.join("")}</div></div></li>`;
}

// ---------- lembretes ----------
function renderReminders() {
  const r = S.reminders;
  if (!r) { $("remBox").hidden = true; return; }
  $("remBox").hidden = false;
  $("remTitle").textContent = `Lembretes de amanhã (${pd(r.date).toLocaleDateString("pt-BR", { day: "numeric", month: "short" })})`;
  $("remMode").textContent = !S.biz.reminderEnabled
    ? "Lembretes desligados nas Configurações."
    : S.auto
      ? `Envio automático pelo WhatsApp às ${S.biz.reminderTime}.`
      : "O envio automático ainda não está ligado no servidor. Toque em Enviar: o WhatsApp abre com a mensagem pronta.";
  $("remList").innerHTML = r.items.length ? r.items.map((b) => {
    const status = b.reminderSentAt ? `<span class="badge ok">enviado</span>` : b.reminderError ? `<span class="badge">erro: ${esc(b.reminderError)}</span>` : "";
    const link = b.whatsapp ? `https://wa.me/${b.whatsapp}?text=${encodeURIComponent(b.text)}` : "";
    const btn = !link ? `<span class="small mut">sem telefone</span>`
      : `<a class="btn2" href="${esc(link)}" target="_blank" rel="noopener" data-remind="${b.id}">${b.reminderSentAt ? "Reenviar" : "Enviar"}</a>`;
    return `<li><div><b>${esc(b.time)} · ${esc(b.clientName)}</b><div class="small mut">${esc(b.serviceName)}</div>${status}</div>${S.auto && !b.reminderError ? status ? "" : `<span class="small mut">às ${esc(S.biz.reminderTime)}</span>` : btn}</li>`;
  }).join("") : `<li class="mut">Nenhum atendimento confirmado para amanhã.</li>`;
}

$("remList").addEventListener("click", (e) => {
  const a = e.target.closest("[data-remind]");
  if (!a) return;
  // Marca como enviado; a mensagem em si sai pelo WhatsApp que acabou de abrir.
  api("POST", `/bookings/${a.dataset.remind}/reminded`, {}).then(loadReminders).catch(() => {});
});

// ---------- folgas e feriados ----------
const fmtD = (d) => pd(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
function renderBlocks() {
  const list = S.blocks.filter((b) => b.to >= today());
  $("blkList").innerHTML = list.length ? list.map((b) => `<li><div><b>${esc(b.from === b.to ? fmtD(b.from) : `${fmtD(b.from)} a ${fmtD(b.to)}`)}</b>${b.reason ? `<div class="small mut">${esc(b.reason)}</div>` : ""}</div><button type="button" class="x" data-unblock="${b.id}" aria-label="Desbloquear">×</button></li>`).join("")
    : `<li class="mut">Nenhum dia bloqueado.</li>`;
}

$("fBlock").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("blkErr").textContent = "";
  const from = $("bFrom").value, to = $("bTo").value || from;
  if (!from) { $("blkErr").textContent = "Escolha a data."; return; }
  try {
    const r = await api("POST", "/blocks", { from, to, reason: $("bReason").value.trim() });
    $("bReason").value = "";
    toast(r.bookingsInside ? `Bloqueado. Atenção: ${r.bookingsInside} agendamento(s) já marcado(s) nesse período. Avise as clientes ou cancele.` : "Dias bloqueados.");
    await loadBlocks();
    render();
  } catch (ex) { $("blkErr").textContent = ex.message; }
});
$("bFrom").addEventListener("change", () => { if (!$("bTo").value || $("bTo").value < $("bFrom").value) $("bTo").value = $("bFrom").value; });
$("bHolidays").addEventListener("click", async () => {
  try {
    const r = await api("POST", "/blocks/holidays", {});
    toast(r.added.length ? `${r.added.length} feriados nacionais bloqueados.` : "Os feriados nacionais já estavam bloqueados.");
    await loadBlocks();
    render();
  } catch (ex) { toast(ex.message); }
});

// ---------- novo agendamento ----------
async function fillManual(preferTime) {
  const sel = $("mSvc");
  const cur = sel.value;
  sel.innerHTML = S.services.map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(dur(s.duration))})${s.active ? "" : " · inativo"}</option>`).join("");
  if (S.services.some((s) => String(s.id) === cur)) sel.value = cur;
  if (!$("mDate").value) $("mDate").value = S.day;
  await fillTimes(preferTime);
}

let timesReq = 0;
async function fillTimes(preferTime) {
  const el = $("mTime");
  const keep = preferTime || el.value;
  const serviceId = $("mSvc").value;
  const date = $("mDate").value;
  if (!serviceId || !date) { el.innerHTML = `<option value="">—</option>`; return; }
  const req = ++timesReq;
  let slots = [];
  try { slots = await api("GET", `/availability?serviceId=${serviceId}&date=${date}`); } catch { /* mostra vazio */ }
  if (req !== timesReq) return;
  const free = slots.filter((s) => s.ok);
  el.innerHTML = free.length ? free.map((s) => `<option>${esc(s.time)}</option>`).join("") : `<option value="">Sem horário livre</option>`;
  if (free.some((s) => s.time === keep)) el.value = keep;
}

$("mSvc").addEventListener("change", () => fillTimes());
$("mDate").addEventListener("change", () => fillTimes());

$("fManual").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("mErr");
  err.textContent = "";
  const body = {
    serviceId: Number($("mSvc").value), date: $("mDate").value, time: $("mTime").value,
    name: $("mName").value.trim(), phone: $("mPhone").value.trim(), note: $("mNote").value.trim(),
  };
  if (!body.serviceId || !body.date || !body.time) { err.textContent = "Escolha serviço, dia e um horário livre."; return; }
  try {
    const b = await api("POST", "/bookings", body);
    ["mName", "mPhone", "mNote"].forEach((id) => { $(id).value = ""; });
    toast(`${b.clientName} agendado às ${b.time}.`);
    S.day = b.date;
    S.weekStart = mondayOf(b.date);
    await loadBookings();
  } catch (ex) { err.textContent = ex.message; await fillTimes(); }
});

// ---------- configurações ----------
function renderSettings() {
  const b = S.biz;
  $("sName").value = b.name;
  $("sSlug").value = b.slug;
  $("sTag").value = b.tagline;
  $("sPhone").value = b.phone;
  $("sStep").value = String(b.step);
  $("sDays").value = String(b.bookingDays);
  const zones = TIMEZONES.includes(b.timezone) ? TIMEZONES : [b.timezone, ...TIMEZONES];
  $("sTz").innerHTML = zones.map((z) => `<option value="${esc(z)}">${esc(z.replace("America/", "").replace("_", " "))}</option>`).join("");
  $("sTz").value = b.timezone;
  $("sDep").value = String(b.depositPercent);
  $("sHold").value = String(b.depositHoldMinutes);
  if (!$("sHold").value) $("sHold").insertAdjacentHTML("beforeend", `<option value="${b.depositHoldMinutes}">${b.depositHoldMinutes} min</option>`), ($("sHold").value = String(b.depositHoldMinutes));
  $("sKeyType").value = b.pixKeyType;
  $("sKey").value = b.pixKey;
  $("sPixName").value = b.pixName;
  $("sPixCity").value = b.pixCity;
  $("sNotice").value = String(b.cancelNoticeHours);
  $("sPolicy").value = b.policy;
  $("sRem").checked = b.reminderEnabled;
  $("sRemTime").value = b.reminderTime;
  $("sL1").value = b.lunch?.[0] || "";
  $("sL2").value = b.lunch?.[1] || "";
  $("sHours").innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const h = b.hours[String(d)];
    return `<label><input type="checkbox" id="hO${d}" ${h ? "checked" : ""}>${WD[d]}</label><input type="time" id="hA${d}" value="${esc(h?.[0] || "09:00")}" aria-label="${WD[d]}, abre"><input type="time" id="hB${d}" value="${esc(h?.[1] || "18:00")}" aria-label="${WD[d]}, fecha">`;
  }).join("");
  $("sSvcs").innerHTML = S.services.map(svcRow).join("");
}

const svcRow = (s) => `<div class="svrow" data-id="${s.id ?? ""}"><input aria-label="Nome do serviço" value="${esc(s.name)}" maxlength="60"><input aria-label="Duração em minutos" type="number" min="5" max="600" step="5" value="${esc(s.duration)}"><input aria-label="Preço em reais" type="number" min="0" step="0.01" value="${esc(s.price)}"><span class="chk"><input type="checkbox" aria-label="Visível para clientes" ${s.active ? "checked" : ""}></span><button type="button" class="x" aria-label="Remover serviço">×</button></div>`;

document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-open-cfg]")) return;
  e.preventDefault();
  $("cfg").open = true;
  $("cfg").scrollIntoView();
});
$("sAdd").addEventListener("click", () => {
  $("sSvcs").insertAdjacentHTML("beforeend", svcRow({ name: "", duration: 30, price: 0, active: true }));
  $("sSvcs").lastElementChild.querySelector("input").focus();
});

$("fBiz").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("bizErr");
  err.textContent = "";
  const hours = {};
  for (const d of [0, 1, 2, 3, 4, 5, 6]) hours[String(d)] = $(`hO${d}`).checked ? [$(`hA${d}`).value, $(`hB${d}`).value] : null;
  const l1 = $("sL1").value, l2 = $("sL2").value;
  try {
    S.biz = await api("PUT", "/business", {
      name: $("sName").value.trim(), slug: $("sSlug").value.trim().toLowerCase(), tagline: $("sTag").value.trim(),
      phone: $("sPhone").value.trim(), timezone: $("sTz").value, step: Number($("sStep").value),
      bookingDays: Number($("sDays").value), lunch: l1 && l2 ? [l1, l2] : null, hours,
      depositPercent: Number($("sDep").value || 0), depositHoldMinutes: Number($("sHold").value),
      pixKeyType: $("sKeyType").value, pixKey: $("sKey").value.trim(), pixName: $("sPixName").value.trim(), pixCity: $("sPixCity").value.trim(),
      cancelNoticeHours: Number($("sNotice").value || 0), policy: $("sPolicy").value.trim(),
      reminderEnabled: $("sRem").checked, reminderTime: $("sRemTime").value || "18:00",
    });
    renderHeader();
    renderSettings();
    renderReminders();
    render();
    toast("Configurações salvas.");
  } catch (ex) { err.textContent = ex.message; }
});

$("fSvcs").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("svcErr");
  err.textContent = "";
  const rows = [...$("sSvcs").children].map((r) => {
    const [n, d, p, a] = r.querySelectorAll("input");
    return { id: r.dataset.id ? Number(r.dataset.id) : null, name: n.value.trim(), duration: Number(d.value), price: Number(p.value || 0), active: a.checked };
  }).filter((s) => s.name);
  const keep = new Set(rows.filter((r) => r.id).map((r) => r.id));
  try {
    for (const s of S.services) if (!keep.has(s.id)) await api("DELETE", `/services/${s.id}`);
    for (const r of rows) {
      const body = { name: r.name, duration: r.duration, price: r.price, active: r.active };
      if (!r.id) await api("POST", "/services", body);
      else {
        const old = S.services.find((s) => s.id === r.id);
        if (old.name !== r.name || old.duration !== r.duration || old.price !== r.price || old.active !== r.active) await api("PUT", `/services/${r.id}`, body);
      }
    }
    toast("Serviços salvos.");
  } catch (ex) { err.textContent = ex.message; }
  S.services = await api("GET", "/services");
  $("sSvcs").innerHTML = S.services.map(svcRow).join("");
  renderHeader();
  fillManual();
});

// ---------- navegação e ações ----------
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.day) { S.day = b.dataset.day; $("mDate").value = S.day; render(); }
  else if (b.dataset.new) { $("mDate").value = S.day; await fillTimes(b.dataset.new); $("mName").focus(); }
  else if (b.dataset.deposit) {
    b.disabled = true;
    try { await api("POST", `/bookings/${b.dataset.deposit}/deposit`, {}); toast("Sinal registrado: horário confirmado."); await Promise.all([loadBookings(), loadReminders()]); }
    catch (ex) { toast(ex.message); b.disabled = false; }
  } else if (b.dataset.unblock) {
    try { await api("DELETE", `/blocks/${b.dataset.unblock}`); toast("Dia liberado."); await loadBlocks(); render(); }
    catch (ex) { toast(ex.message); }
  } else if (b.dataset.cancel) {
    if (!armed(b, "Confirmar cancelamento")) return;
    b.disabled = true;
    try { await api("POST", `/bookings/${b.dataset.cancel}/cancel`, {}); toast("Agendamento cancelado."); await Promise.all([loadBookings(), loadReminders()]); }
    catch (ex) { toast(ex.message); b.disabled = false; }
  } else if (b.classList.contains("x")) b.closest(".svrow").remove();
});

$("wPrev").addEventListener("click", () => { S.weekStart = addDays(S.weekStart, -7); S.day = S.weekStart; loadBookings(); });
$("wNext").addEventListener("click", () => { S.weekStart = addDays(S.weekStart, 7); S.day = S.weekStart; loadBookings(); });
$("wToday").addEventListener("click", () => { S.day = today(); S.weekStart = mondayOf(S.day); loadBookings(); });

$("bCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("pubLink").textContent); toast("Link copiado."); }
  catch { toast("Não deu para copiar. Selecione o link e copie manualmente."); }
});
$("bLogout").addEventListener("click", async () => {
  try { await api("POST", "/auth/logout", {}); } finally { location.replace("/#entrar"); }
});

// Atualiza a agenda a cada minuto, para ver agendamentos novos dos clientes.
setInterval(() => { if (S.biz && document.visibilityState === "visible") { loadBookings(); loadReminders(); } }, 60000);

start();
