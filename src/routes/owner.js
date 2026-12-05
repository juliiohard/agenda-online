import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { BookingError, cancelBooking, createBooking } from "../bookings.js";
import { businessSchema, date, ownerBookingSchema, parse, serviceSchema } from "../schemas.js";
import { bookingOut, businessOut, serviceOut } from "../serialize.js";
import { busyBetween, slotsForDay } from "../slots.js";
import { toMin } from "../time.js";

/** Rotas do painel do dono. Todas exigem login e só enxergam o negócio dele. */
export function ownerRoutes(db) {
  const r = Router();
  r.use(requireAuth);

  r.get("/business", (req, res) => res.json(businessOut(req.business)));

  r.put("/business", (req, res) => {
    const d = parse(businessSchema, req.body, res);
    if (!d) return;
    const taken = db.prepare("SELECT 1 FROM businesses WHERE slug = ? AND id != ?").get(d.slug, req.business.id);
    if (taken) return res.status(409).json({ error: "Esse endereço já está em uso. Escolha outro.", field: "slug" });
    const hours = {};
    for (const k of ["0", "1", "2", "3", "4", "5", "6"]) hours[k] = d.hours[k] ? d.hours[k].map(toMin) : null;
    db.prepare(
      `UPDATE businesses SET name=?, slug=?, tagline=?, phone=?, timezone=?, step=?, lunch_start=?, lunch_end=?,
         hours_json=?, booking_days=? WHERE id=?`,
    ).run(d.name, d.slug, d.tagline, d.phone, d.timezone, d.step, d.lunch ? toMin(d.lunch[0]) : null,
      d.lunch ? toMin(d.lunch[1]) : null, JSON.stringify(hours), d.bookingDays, req.business.id);
    res.json(businessOut(db.prepare("SELECT * FROM businesses WHERE id = ?").get(req.business.id)));
  });

  // ---- serviços ----
  r.get("/services", (req, res) => {
    const rows = db.prepare("SELECT * FROM services WHERE business_id = ? ORDER BY position, id").all(req.business.id);
    res.json(rows.map(serviceOut));
  });

  r.post("/services", (req, res) => {
    const d = parse(serviceSchema, req.body, res);
    if (!d) return;
    const pos = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM services WHERE business_id = ?").get(req.business.id).p;
    const info = db.prepare("INSERT INTO services (business_id, name, duration, price_cents, active, position) VALUES (?, ?, ?, ?, ?, ?)")
      .run(req.business.id, d.name, d.duration, Math.round(d.price * 100), d.active ? 1 : 0, pos);
    res.status(201).json(serviceOut(db.prepare("SELECT * FROM services WHERE id = ?").get(info.lastInsertRowid)));
  });

  r.put("/services/:id", (req, res) => {
    const d = parse(serviceSchema, req.body, res);
    if (!d) return;
    const info = db.prepare("UPDATE services SET name=?, duration=?, price_cents=?, active=? WHERE id=? AND business_id=?")
      .run(d.name, d.duration, Math.round(d.price * 100), d.active ? 1 : 0, Number(req.params.id), req.business.id);
    if (!info.changes) return res.status(404).json({ error: "Serviço não encontrado." });
    res.json(serviceOut(db.prepare("SELECT * FROM services WHERE id = ?").get(Number(req.params.id))));
  });

  r.delete("/services/:id", (req, res) => {
    // Agendamentos antigos guardam o nome e o preço, então nada se perde.
    const info = db.prepare("DELETE FROM services WHERE id = ? AND business_id = ?").run(Number(req.params.id), req.business.id);
    if (!info.changes) return res.status(404).json({ error: "Serviço não encontrado." });
    res.json({ ok: true });
  });

  // ---- agendamentos ----
  r.get("/bookings", (req, res) => {
    const q = parse(z.object({ from: date, to: date }), req.query, res);
    if (!q) return;
    const rows = db.prepare(
      `SELECT * FROM bookings WHERE business_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min`,
    ).all(req.business.id, q.from, q.to);
    res.json(rows.map(bookingOut));
  });

  r.get("/availability", (req, res) => {
    const q = parse(z.object({ serviceId: z.coerce.number().int(), date }), req.query, res);
    if (!q) return;
    const s = db.prepare("SELECT * FROM services WHERE id = ? AND business_id = ?").get(q.serviceId, req.business.id);
    if (!s) return res.status(404).json({ error: "Serviço não encontrado." });
    const busy = busyBetween(db, req.business.id, q.date, q.date);
    const slots = slotsForDay(req.business, q.date, s.duration, busy, { allowPast: true });
    res.json(slots.map(({ time, ok }) => ({ time, ok })));
  });

  r.post("/bookings", (req, res) => {
    const d = parse(ownerBookingSchema, req.body, res);
    if (!d) return;
    try {
      res.status(201).json(bookingOut(createBooking(db, req.business, d, { createdBy: "owner" })));
    } catch (e) {
      if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  r.post("/bookings/:id/cancel", (req, res) => {
    const b = db.prepare("SELECT id FROM bookings WHERE id = ? AND business_id = ?").get(Number(req.params.id), req.business.id);
    if (!b) return res.status(404).json({ error: "Agendamento não encontrado." });
    res.json(bookingOut(cancelBooking(db, b.id)));
  });

  return r;
}
