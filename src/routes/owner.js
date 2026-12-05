import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { BookingError, cancelBooking, confirmDeposit, createBooking } from "../bookings.js";
import { normalizePixKey } from "../pix.js";
import { blockSchema, businessSchema, date, ownerBookingSchema, parse, serviceSchema } from "../schemas.js";
import { nationalHolidays } from "../holidays.js";
import { config } from "../config.js";
import { reminderFields, reminderText, waNumber } from "../reminders.js";
import { bookingOut, businessOut, serviceOut } from "../serialize.js";
import { blocksBetween, busyBetween, expirePending, slotsForDay } from "../slots.js";
import { addDays, nowIn, toMin } from "../time.js";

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
    let pixKey = "";
    if (d.pixKeyType || d.pixKey) {
      pixKey = normalizePixKey(d.pixKeyType, d.pixKey);
      if (!pixKey) return res.status(400).json({ error: "Chave Pix inválida para o tipo escolhido.", field: "pixKey" });
      if (!d.pixName || !d.pixCity) return res.status(400).json({ error: "Informe o nome e a cidade do titular do Pix.", field: "pixName" });
    }
    if (d.depositPercent > 0 && !pixKey) {
      return res.status(400).json({ error: "Para cobrar sinal, cadastre a chave Pix.", field: "pixKey" });
    }
    const hours = {};
    for (const k of ["0", "1", "2", "3", "4", "5", "6"]) hours[k] = d.hours[k] ? d.hours[k].map(toMin) : null;
    db.prepare(
      `UPDATE businesses SET name=?, slug=?, tagline=?, phone=?, timezone=?, step=?, lunch_start=?, lunch_end=?,
         hours_json=?, booking_days=?, deposit_percent=?, deposit_hold_minutes=?, pix_key_type=?, pix_key=?,
         pix_name=?, pix_city=?, policy=?, cancel_notice_hours=?, reminder_enabled=?, reminder_minute=? WHERE id=?`,
    ).run(d.name, d.slug, d.tagline, d.phone, d.timezone, d.step, d.lunch ? toMin(d.lunch[0]) : null,
      d.lunch ? toMin(d.lunch[1]) : null, JSON.stringify(hours), d.bookingDays, d.depositPercent, d.depositHoldMinutes,
      pixKey ? d.pixKeyType : "", pixKey, pixKey ? d.pixName : "", pixKey ? d.pixCity : "", d.policy, d.cancelNoticeHours,
      d.reminderEnabled ? 1 : 0, toMin(d.reminderTime), req.business.id);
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
    expirePending(db);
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
    const blocks = blocksBetween(db, req.business.id, q.date, q.date);
    const slots = slotsForDay(req.business, q.date, s.duration, busy, { allowPast: true, blocks });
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

  r.post("/bookings/:id/deposit", (req, res) => {
    try {
      res.json(bookingOut(confirmDeposit(db, req.business, Number(req.params.id))));
    } catch (e) {
      if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  /** Lembretes de amanhã com texto pronto, para o botão de envio manual no painel. */
  r.get("/reminders", (req, res) => {
    const tomorrow = addDays(nowIn(req.business.timezone).date, 1);
    const base = config.publicUrl || `${req.protocol}://${req.get("host")}`;
    const rows = db.prepare("SELECT * FROM bookings WHERE business_id = ? AND date = ? AND status = 'confirmed' ORDER BY start_min").all(req.business.id, tomorrow);
    res.json({
      date: tomorrow,
      items: rows.map((b) => ({ ...bookingOut(b), whatsapp: waNumber(b.client_phone), text: reminderText(reminderFields(b, req.business, base)) })),
    });
  });

  // Lembrete enviado à mão pelo WhatsApp (quando o envio automático não está configurado).
  r.post("/bookings/:id/reminded", (req, res) => {
    const info = db.prepare("UPDATE bookings SET reminder_sent_at = datetime('now'), reminder_error = NULL WHERE id = ? AND business_id = ?")
      .run(Number(req.params.id), req.business.id);
    if (!info.changes) return res.status(404).json({ error: "Agendamento não encontrado." });
    res.json(bookingOut(db.prepare("SELECT * FROM bookings WHERE id = ?").get(Number(req.params.id))));
  });

  // ---- folgas e feriados ----
  const blockOut = (b) => ({ id: b.id, from: b.date_from, to: b.date_to, reason: b.reason });
  const activeInRange = db.prepare(
    "SELECT COUNT(*) AS n FROM bookings WHERE business_id = ? AND status IN ('confirmed','pending') AND date BETWEEN ? AND ?",
  );

  r.get("/blocks", (req, res) => {
    const since = addDays(nowIn(req.business.timezone).date, -30);
    res.json(db.prepare("SELECT * FROM blocks WHERE business_id = ? AND date_to >= ? ORDER BY date_from").all(req.business.id, since).map(blockOut));
  });

  r.post("/blocks", (req, res) => {
    const d = parse(blockSchema, req.body, res);
    if (!d) return;
    const info = db.prepare("INSERT INTO blocks (business_id, date_from, date_to, reason) VALUES (?, ?, ?, ?)").run(req.business.id, d.from, d.to, d.reason);
    const block = blockOut(db.prepare("SELECT * FROM blocks WHERE id = ?").get(info.lastInsertRowid));
    // Não cancela nada sozinho: avisa o dono para falar com quem já estava marcado.
    res.status(201).json({ ...block, bookingsInside: activeInRange.get(req.business.id, d.from, d.to).n });
  });

  r.delete("/blocks/:id", (req, res) => {
    const info = db.prepare("DELETE FROM blocks WHERE id = ? AND business_id = ?").run(Number(req.params.id), req.business.id);
    if (!info.changes) return res.status(404).json({ error: "Bloqueio não encontrado." });
    res.json({ ok: true });
  });

  /** Bloqueia os feriados nacionais dos próximos 12 meses que ainda não estão bloqueados. */
  r.post("/blocks/holidays", (req, res) => {
    const today = nowIn(req.business.timezone).date;
    const until = addDays(today, 365);
    const year = Number(today.slice(0, 4));
    const list = [...nationalHolidays(year), ...nationalHolidays(year + 1)].filter((h) => h.date >= today && h.date <= until);
    const covered = db.prepare("SELECT 1 FROM blocks WHERE business_id = ? AND date_from <= ? AND date_to >= ?");
    const ins = db.prepare("INSERT INTO blocks (business_id, date_from, date_to, reason) VALUES (?, ?, ?, ?)");
    const added = db.transaction(() => list.filter((h) => !covered.get(req.business.id, h.date, h.date)).map((h) => {
      ins.run(req.business.id, h.date, h.date, h.name);
      return h;
    }))();
    res.status(201).json({ added });
  });

  r.post("/bookings/:id/cancel", (req, res) => {
    const b = db.prepare("SELECT id FROM bookings WHERE id = ? AND business_id = ?").get(Number(req.params.id), req.business.id);
    if (!b) return res.status(404).json({ error: "Agendamento não encontrado." });
    res.json(bookingOut(cancelBooking(db, b.id)));
  });

  return r;
}
