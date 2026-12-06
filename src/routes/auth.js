import { Router } from "express";
import { config } from "../config.js";
import {
  createSession, destroyAllSessions, destroySession, dummyVerify, hashPassword, isAdmin, randomToken, requireAuth, sha256, verifyPassword,
} from "../auth.js";
import { billingOut } from "../billing.js";
import { resetEmail } from "../mailer.js";
import { changePasswordSchema, forgotSchema, loginSchema, parse, resetSchema, signupSchema } from "../schemas.js";
import { businessOut } from "../serialize.js";
import { rateLimit } from "../security.js";

const DEFAULT_HOURS = { 0: null, 1: [540, 1080], 2: [540, 1080], 3: [540, 1080], 4: [540, 1080], 5: [540, 1080], 6: [540, 780] };
const DEFAULT_SERVICES = [
  ["Atendimento", 30, 0],
  ["Atendimento longo", 60, 0],
];

export function slugify(text) {
  return (
    text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "agenda"
  ).padEnd(3, "0");
}

function uniqueSlug(db, base) {
  const exists = db.prepare("SELECT 1 FROM businesses WHERE slug = ?");
  let slug = base;
  for (let i = 2; exists.get(slug); i++) slug = `${base}-${i}`;
  return slug;
}

export function authRoutes(db, { mailer = null } = {}) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: "Muitas tentativas de login. Aguarde 15 minutos." });

  r.post("/signup", limiter, async (req, res) => {
    const data = parse(signupSchema, req.body, res);
    if (!data) return;
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(data.email)) {
      return res.status(409).json({ error: "Já existe uma conta com esse e-mail.", field: "email" });
    }
    const passwordHash = await hashPassword(data.password);
    const userId = db.transaction(() => {
      const u = db.prepare("INSERT INTO users (email, name, password_hash, terms_accepted_at) VALUES (?, ?, ?, datetime('now'))").run(data.email, data.name, passwordHash);
      const trialEnds = Math.floor(Date.now() / 1000) + config.plan.trialDays * 86400;
      const b = db
        .prepare(`INSERT INTO businesses (owner_id, slug, name, timezone, lunch_start, lunch_end, hours_json, deposit_percent, plan_status, trial_ends_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, 15, 'trial', ?)`)
        .run(u.lastInsertRowid, uniqueSlug(db, slugify(data.businessName)), data.businessName, config.defaultTimezone, 720, 780, JSON.stringify(DEFAULT_HOURS), trialEnds);
      const ins = db.prepare("INSERT INTO services (business_id, name, duration, price_cents, position) VALUES (?, ?, ?, ?, ?)");
      DEFAULT_SERVICES.forEach(([n, d, p], i) => ins.run(b.lastInsertRowid, n, d, p, i));
      return u.lastInsertRowid;
    })();
    createSession(db, res, userId);
    res.status(201).json({ ok: true });
  });

  r.post("/login", limiter, async (req, res) => {
    const data = parse(loginSchema, req.body, res);
    if (!data) return;
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(data.email);
    const ok = user ? await verifyPassword(data.password, user.password_hash) : await dummyVerify(data.password);
    if (!ok) return res.status(401).json({ error: "E-mail ou senha incorretos." });
    createSession(db, res, user.id);
    res.json({ ok: true });
  });

  r.post("/logout", (req, res) => {
    destroySession(db, req, res);
    res.json({ ok: true });
  });

  r.get("/me", (req, res) => {
    if (!req.user || !req.business) return res.status(401).json({ error: "Não autenticado." });
    res.json({
      user: { name: req.user.name, email: req.user.email },
      business: businessOut(req.business),
      remindersAutomatic: !!(config.whatsapp.token && config.whatsapp.phoneNumberId),
      billing: billingOut(req.business),
      isAdmin: isAdmin(req.user),
    });
  });

  // ---- senha ----
  const resetLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, message: "Muitos pedidos de redefinição. Tente mais tarde." });

  r.post("/forgot", resetLimiter, async (req, res) => {
    const d = parse(forgotSchema, req.body, res);
    if (!d) return;
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(d.email);
    // A resposta é sempre a mesma, para não revelar quais e-mails têm conta.
    const answer = { ok: true, message: "Se houver uma conta com esse e-mail, enviamos um link para criar uma senha nova." };
    if (!user) return res.json(answer);
    const link = createResetLink(db, user.id, baseUrl(req));
    if (mailer) {
      try {
        await mailer.send({ to: user.email, ...resetEmail(user.name.split(" ")[0], link) });
      } catch (e) {
        console.error("Falha ao enviar e-mail de senha:", e.message);
      }
    } else {
      console.log(`[sem SMTP] Link de redefinição para ${user.email}: ${link}`);
    }
    res.json(answer);
  });

  r.post("/reset", resetLimiter, async (req, res) => {
    const d = parse(resetSchema, req.body, res);
    if (!d) return;
    const row = db.prepare("SELECT * FROM password_resets WHERE token_hash = ? AND expires_at > ?").get(sha256(d.token), Math.floor(Date.now() / 1000));
    if (!row) return res.status(400).json({ error: "Este link expirou ou já foi usado. Peça um novo." });
    const hash = await hashPassword(d.password);
    db.transaction(() => {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, row.user_id);
      db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(row.user_id);
      destroyAllSessions(db, row.user_id);
    })();
    createSession(db, res, row.user_id);
    res.json({ ok: true });
  });

  r.post("/password", requireAuth, limiter, async (req, res) => {
    const d = parse(changePasswordSchema, req.body, res);
    if (!d) return;
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!(await verifyPassword(d.current, user.password_hash))) return res.status(400).json({ error: "A senha atual está incorreta.", field: "current" });
    const hash = await hashPassword(d.password);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
    destroyAllSessions(db, user.id);
    createSession(db, res, user.id);
    res.json({ ok: true });
  });

  return r;
}

export const baseUrl = (req) => config.publicUrl || `${req.protocol}://${req.get("host")}`;

/** Gera um link de uso único, válido por 1 hora. */
export function createResetLink(db, userId, base) {
  const token = randomToken();
  db.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, Math.floor(Date.now() / 1000) + 3600);
  return `${base}/redefinir-senha#${token}`;
}
