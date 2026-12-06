import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth.js";
import { accessState } from "../billing.js";
import { parse } from "../schemas.js";
import { baseUrl, createResetLink } from "./auth.js";

/** Painel de administração da plataforma (só para os e-mails em ADMIN_EMAILS). */
export function adminRoutes(db) {
  const r = Router();
  r.use(requireAdmin);

  const list = db.prepare(`
    SELECT b.*, u.email AS owner_email, u.name AS owner_name, u.id AS user_id,
      (SELECT COUNT(*) FROM bookings k WHERE k.business_id = b.id AND k.created_at >= datetime('now', '-30 days') AND k.status IN ('confirmed','pending')) AS bookings_30d,
      (SELECT MAX(k.created_at) FROM bookings k WHERE k.business_id = b.id) AS last_booking
    FROM businesses b JOIN users u ON u.id = b.owner_id ORDER BY b.created_at DESC`);

  const out = (b) => {
    const s = accessState(b);
    const iso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);
    return {
      id: b.id, name: b.name, slug: b.slug, ownerName: b.owner_name, ownerEmail: b.owner_email, userId: b.user_id,
      createdAt: b.created_at, status: s.status, active: s.active, daysLeft: s.daysLeft,
      trialEndsAt: iso(b.trial_ends_at), paidUntil: iso(b.paid_until), subscribed: !!b.asaas_subscription_id,
      bookings30d: b.bookings_30d, lastBooking: b.last_booking,
    };
  };

  r.get("/businesses", (_req, res) => {
    const rows = list.all().map(out);
    const count = (st) => rows.filter((x) => x.status === st).length;
    res.json({
      summary: {
        total: rows.length, trial: count("trial"), active: count("active"), pastDue: count("past_due"),
        canceled: count("canceled"), comp: count("comp"), blocked: rows.filter((x) => !x.active).length,
      },
      businesses: rows,
    });
  });

  const actionSchema = z.discriminatedUnion("action", [
    z.object({ action: z.literal("extend_trial"), days: z.number().int().min(1).max(365) }),
    z.object({ action: z.literal("comp"), value: z.boolean() }),
  ]);

  r.post("/businesses/:id", (req, res) => {
    const d = parse(actionSchema, req.body, res);
    if (!d) return;
    const b = db.prepare("SELECT * FROM businesses WHERE id = ?").get(Number(req.params.id));
    if (!b) return res.status(404).json({ error: "Negócio não encontrado." });
    const now = Math.floor(Date.now() / 1000);
    if (d.action === "extend_trial") {
      const from = Math.max(now, b.trial_ends_at || 0);
      db.prepare("UPDATE businesses SET trial_ends_at = ?, plan_status = CASE WHEN plan_status IN ('canceled') AND (paid_until IS NULL OR paid_until < ?) THEN 'trial' ELSE plan_status END WHERE id = ?")
        .run(from + d.days * 86400, now, b.id);
    } else {
      const back = b.asaas_subscription_id ? (b.paid_until && b.paid_until > now ? "active" : "past_due") : "trial";
      db.prepare("UPDATE businesses SET plan_status = ? WHERE id = ?").run(d.value ? "comp" : back, b.id);
    }
    res.json(out(list.all().find((x) => x.id === b.id)));
  });

  /** Gera um link de nova senha para mandar à pessoa (útil quando o e-mail não chega). */
  r.post("/users/:id/reset-link", (req, res) => {
    const u = db.prepare("SELECT id FROM users WHERE id = ?").get(Number(req.params.id));
    if (!u) return res.status(404).json({ error: "Usuário não encontrado." });
    res.json({ link: createResetLink(db, u.id, baseUrl(req)), expiresInMinutes: 60 });
  });

  return r;
}
