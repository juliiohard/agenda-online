import { Router } from "express";
import { config } from "../config.js";
import { createSession, destroySession, dummyVerify, hashPassword, verifyPassword } from "../auth.js";
import { loginSchema, parse, signupSchema } from "../schemas.js";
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

export function authRoutes(db) {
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
      const u = db.prepare("INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)").run(data.email, data.name, passwordHash);
      const b = db
        .prepare("INSERT INTO businesses (owner_id, slug, name, timezone, lunch_start, lunch_end, hours_json, deposit_percent) VALUES (?, ?, ?, ?, ?, ?, ?, 15)")
        .run(u.lastInsertRowid, uniqueSlug(db, slugify(data.businessName)), data.businessName, config.defaultTimezone, 720, 780, JSON.stringify(DEFAULT_HOURS));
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
    });
  });

  return r;
}
