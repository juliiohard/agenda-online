import { Router } from "express";
import { z } from "zod";
import { BookingError, cancelBooking, createBooking } from "../bookings.js";
import { parse, publicBookingSchema } from "../schemas.js";
import { businessOut, serviceOut } from "../serialize.js";
import { rateLimit } from "../security.js";
import { availability } from "../slots.js";
import { addDays, nowIn, toHHMM } from "../time.js";

/** Rotas abertas: o cliente agenda sem precisar de conta. */
export function publicRoutes(db) {
  const r = Router();
  const bookLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 15, message: "Muitos agendamentos seguidos. Tente mais tarde." });
  const bySlug = db.prepare("SELECT * FROM businesses WHERE slug = ?");

  const loadBusiness = (req, res, next) => {
    req.biz = bySlug.get(String(req.params.slug).toLowerCase());
    if (!req.biz) return res.status(404).json({ error: "Agenda não encontrada." });
    next();
  };

  r.get("/b/:slug", loadBusiness, (req, res) => {
    const { slug, name, tagline, phone, timezone, bookingDays } = businessOut(req.biz);
    const services = db.prepare("SELECT * FROM services WHERE business_id = ? AND active = 1 ORDER BY position, id").all(req.biz.id);
    res.json({ slug, name, tagline, phone, timezone, bookingDays, today: nowIn(req.biz.timezone).date, services: services.map(serviceOut) });
  });

  r.get("/b/:slug/availability", loadBusiness, (req, res) => {
    const q = parse(z.object({ serviceId: z.coerce.number().int() }), req.query, res);
    if (!q) return;
    const s = db.prepare("SELECT * FROM services WHERE id = ? AND business_id = ? AND active = 1").get(q.serviceId, req.biz.id);
    if (!s) return res.status(404).json({ error: "Serviço não encontrado." });
    const today = nowIn(req.biz.timezone).date;
    res.json(availability(db, req.biz, s.duration, today, req.biz.booking_days));
  });

  r.post("/b/:slug/bookings", bookLimit, loadBusiness, (req, res) => {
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

  // Link pessoal do cliente para ver ou cancelar o próprio agendamento.
  const byToken = db.prepare(
    "SELECT b.*, z.name AS biz_name, z.slug AS biz_slug, z.phone AS biz_phone, z.timezone AS biz_tz FROM bookings b JOIN businesses z ON z.id = b.business_id WHERE b.cancel_token = ?",
  );

  r.get("/bookings/:token", (req, res) => {
    const b = byToken.get(String(req.params.token));
    if (!b) return res.status(404).json({ error: "Agendamento não encontrado." });
    res.json(publicBooking(b));
  });

  r.post("/bookings/:token/cancel", (req, res) => {
    const b = byToken.get(String(req.params.token));
    if (!b) return res.status(404).json({ error: "Agendamento não encontrado." });
    if (!canCancel(b)) return res.status(409).json({ error: "Esse agendamento não pode mais ser cancelado por aqui. Fale com o estabelecimento." });
    cancelBooking(db, b.id);
    res.json(publicBooking(byToken.get(b.cancel_token)));
  });

  return r;
}

function canCancel(b) {
  if (b.status !== "confirmed") return false;
  const now = nowIn(b.biz_tz);
  return b.date > now.date || (b.date === now.date && b.start_min > now.minutes);
}

/** O que o cliente pode ver: nada de dados de outros clientes. */
function publicBooking(b, biz) {
  const full = biz ? { ...b, biz_name: biz.name, biz_slug: biz.slug, biz_phone: biz.phone, biz_tz: biz.timezone } : b;
  return {
    business: { name: full.biz_name, slug: full.biz_slug, phone: full.biz_phone },
    serviceName: b.service_name,
    price: b.price_cents / 100,
    date: b.date,
    time: toHHMM(b.start_min),
    duration: b.end_min - b.start_min,
    clientName: b.client_name,
    status: b.status,
    canCancel: canCancel(full),
  };
}
