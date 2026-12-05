import { addDays, nowIn, toHHMM, weekday } from "./time.js";

/** Horário de funcionamento do dia: [abre, fecha] em minutos, ou null se fechado. */
export function hoursFor(business, date) {
  const hours = typeof business.hours_json === "string" ? JSON.parse(business.hours_json) : business.hours;
  const h = hours?.[String(weekday(date))];
  return Array.isArray(h) && h.length === 2 && h[0] < h[1] ? h : null;
}

/** Libera os horários de quem não pagou o sinal dentro do prazo. */
export function expirePending(db) {
  db.prepare("UPDATE bookings SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(Math.floor(Date.now() / 1000));
}

/** Agendamentos que ocupam a agenda (confirmados e aguardando sinal) num intervalo de datas. */
export function busyBetween(db, businessId, from, to, ignoreId = null) {
  expirePending(db);
  return db
    .prepare(
      `SELECT id, date, start_min, end_min FROM bookings
       WHERE business_id = ? AND status IN ('confirmed','pending') AND date BETWEEN ? AND ? AND id IS NOT ?`,
    )
    .all(businessId, from, to, ignoreId);
}

/** Folgas e feriados que tocam o intervalo de datas. */
export function blocksBetween(db, businessId, from, to) {
  return db.prepare("SELECT * FROM blocks WHERE business_id = ? AND date_to >= ? AND date_from <= ? ORDER BY date_from")
    .all(businessId, from, to);
}
export const blockOn = (blocks, date) => blocks.find((b) => b.date_from <= date && b.date_to >= date) || null;

/**
 * Lista os horários de início possíveis para um serviço num dia.
 * Cada item: { time: "09:30", start: 570, ok: true|false }.
 * `allowPast` deixa o dono lançar atendimentos de horas que já passaram.
 */
export function slotsForDay(business, date, duration, busy, { now, allowPast = false, blocks = [] } = {}) {
  const h = hoursFor(business, date);
  if (!h || blockOn(blocks, date)) return [];
  const step = business.step || 30;
  const current = now || nowIn(business.timezone);
  const lunch = business.lunch_start != null && business.lunch_end != null ? [business.lunch_start, business.lunch_end] : null;
  const dayBusy = busy.filter((b) => b.date === date);
  const out = [];
  for (let t = h[0]; t + duration <= h[1]; t += step) {
    const end = t + duration;
    if (lunch && t < lunch[1] && end > lunch[0]) continue;
    let ok = true;
    if (!allowPast && (date < current.date || (date === current.date && t <= current.minutes))) ok = false;
    for (const b of dayBusy) if (t < b.end_min && end > b.start_min) ok = false;
    out.push({ time: toHHMM(t), start: t, ok });
  }
  return out;
}

/** Verifica se um intervalo cabe no expediente e não colide com outro agendamento. */
export function checkFits(db, business, date, start, duration, { ignoreId = null, allowPast = false } = {}) {
  const busy = busyBetween(db, business.id, date, date, ignoreId);
  const blocks = blocksBetween(db, business.id, date, date);
  if (blocks.length) return `Dia bloqueado${blocks[0].reason ? ` (${blocks[0].reason})` : ""}.`;
  const slot = slotsForDay(business, date, duration, busy, { allowPast }).find((s) => s.start === start);
  if (!slot) return "Esse horário está fora do expediente.";
  if (!slot.ok) return "Esse horário não está mais disponível.";
  return null;
}

export function availability(db, business, duration, from, days) {
  const to = addDays(from, days - 1);
  const busy = busyBetween(db, business.id, from, to);
  const blocks = blocksBetween(db, business.id, from, to);
  const now = nowIn(business.timezone);
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const slots = slotsForDay(business, date, duration, busy, { now, blocks });
    out.push({ date, open: slots.length > 0, slots: slots.map(({ time, ok }) => ({ time, ok })) });
  }
  return out;
}
