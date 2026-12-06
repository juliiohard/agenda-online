import { Router } from "express";
import { z } from "zod";
import { BookingError, cancelBooking, createBooking, depositEnabled, paymentInfo } from "../bookings.js";
import { parse, publicBookingSchema } from "../schemas.js";
import { accessState } from "../billing.js";
import { serviceOut } from "../serialize.js";
import { rateLimit } from "../security.js";
import { availability, expirePending } from "../slots.js";
import { addDays, minutesBetween, nowIn, toHHMM } from "../time.js";

const UNAVAILABLE = "Agendamentos online temporariamente indisponíveis. Fale direto com o estabelecimento.";

/** Rotas abertas: o cliente agenda sem precisar de conta. */
export function publicRoutes(db) {
  const r = Router();
  const bookLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 15, message: "Muitos agendamentos seguidos. Tente mais tarde." });
  const bySlug = db.prepare("SELECT * FROM businesses WHERE slug = ?");
  const byId = db.prepare("SELECT * FROM businesses WHERE id = ?");

  const loadBusiness = (req, res, next) => {
    req.biz = bySlug.get(String(req.params.slug).toLowerCase());
    if (!req.biz) return res.status(404).json({ error: "Agenda não encontrada." });
    next();
  };
  // Assinatura vencida: a página continua no ar, mas não aceita novos agendamentos.
  const requireActive = (req, res, next) => {
    if (!accessState(req.biz).active) return res.status(403).json({ error: UNAVAILABLE, unavailable: true });
    next();
  };

  r.get("/b/:slug", loadBusiness, (req, res) => {
    const b = req.biz;
    const available = accessState(b).active;
    const services = available ? db.prepare("SELECT * FROM services WHERE business_id = ? AND active = 1 ORDER BY position, id").all(b.id) : [];
    res.json({
      available,
      slug: b.slug, name: b.name, tagline: b.tagline, phone: b.phone, timezone: b.timezone,
      bookingDays: b.booking_days, today: nowIn(b.timezone).date, policy: b.policy, cancelNoticeHours: b.cancel_notice_hours,
      reminderTime: b.reminder_enabled ? toHHMM(b.reminder_minute) : null,
      deposit: depositEnabled(b) ? { percent: b.deposit_percent, holdMinutes: b.deposit_hold_minutes } : null,
      services: services.map(serviceOut),
    });
  });

  r.get("/b/:slug/availability", loadBusiness, requireActive, (req, res) => {
    const q = parse(z.object({ serviceId: z.coerce.number().int() }), req.query, res);
    if (!q) return;
    const s = db.prepare("SELECT * FROM services WHERE id = ? AND business_id = ? AND active = 1").get(q.serviceId, req.biz.id);
    if (!s) return res.status(404).json({ error: "Serviço não encontrado." });
    const today = nowIn(req.biz.timezone).date;
    res.json(availability(db, req.biz, s.duration, today, req.biz.booking_days));
  });

  r.post("/b/:slug/bookings", bookLimit, loadBusiness, requireActive, (req, res) => {
    const d = parse(publicBookingSchema, req.body, res);
    if (!d) return;
    const today = nowIn(req.biz.timezone).date;
    if (d.date > addDays(today, req.biz.booking_days - 1)) {
      return res.status(400).json({ error: "Essa data ainda não está aberta para agendamento." });
    }
    try {
      const b = createBooking(db, req.biz, d, { createdBy: "client" });
      res.status(201).json({ token: b.cancel_token, ...publicBooking(b, req.biz) });
    } catch (e) {
      if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  // Link pessoal do cliente para ver, pagar o sinal ou cancelar.
  const byToken = db.prepare("SELECT * FROM bookings WHERE cancel_token = ?");
  const load = (token) => {
    expirePending(db);
    const b = byToken.get(String(token));
    return b ? { b, biz: byId.get(b.business_id) } : null;
  };

  r.get("/bookings/:token", (req, res) => {
    const found = load(req.params.token);
    if (!found) return res.status(404).json({ error: "Agendamento não encontrado." });
    res.json(publicBooking(found.b, found.biz));
  });

  r.post("/bookings/:token/cancel", (req, res) => {
    const found = load(req.params.token);
    if (!found) return res.status(404).json({ error: "Agendamento não encontrado." });
    if (!canCancel(found.b, found.biz)) {
      const h = found.biz.cancel_notice_hours;
      return res.status(409).json({ error: `Pelo link, o cancelamento só pode ser feito até ${h} hora${h === 1 ? "" : "s"} antes. Fale com o estabelecimento.` });
    }
    res.json(publicBooking(cancelBooking(db, found.b.id), found.biz));
  });

  return r;
}

/**
 * Quem ainda não pagou o sinal pode desistir até o horário.
 * Confirmados respeitam a antecedência mínima definida pelo negócio.
 */
function canCancel(b, biz) {
  if (b.status !== "confirmed" && b.status !== "pending") return false;
  const now = nowIn(biz.timezone);
  const left = minutesBetween(now.date, now.minutes, b.date, b.start_min);
  if (b.status === "pending") return left > 0;
  return left > 0 && left >= biz.cancel_notice_hours * 60;
}

/** O que o cliente pode ver: nada de dados de outros clientes. */
function publicBooking(b, biz) {
  return {
    business: { name: biz.name, slug: biz.slug, phone: biz.phone, timezone: biz.timezone, policy: biz.policy, cancelNoticeHours: biz.cancel_notice_hours },
    serviceName: b.service_name,
    price: b.price_cents / 100,
    date: b.date,
    time: toHHMM(b.start_min),
    duration: b.end_min - b.start_min,
    clientName: b.client_name,
    status: b.status,
    canCancel: canCancel(b, biz),
    payment: paymentInfo(biz, b),
  };
}
