import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.js";

const scrypt = promisify(crypto.scrypt);
const COOKIE = "sid";
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Senha guardada como "scrypt$sal$hash" (nunca em texto puro). */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 64, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [alg, saltB64, keyB64] = String(stored).split("$");
  if (alg !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(password.normalize("NFKC"), Buffer.from(saltB64, "base64"), expected.length, SCRYPT);
  return crypto.timingSafeEqual(key, expected);
}

// Hash usado quando o e-mail não existe, para o login levar o mesmo tempo.
let dummyHash;
export async function dummyVerify(password) {
  dummyHash ??= await hashPassword("senha-ficticia-para-tempo-constante");
  await verifyPassword(password, dummyHash);
  return false;
}

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

export function createSession(db, res, userId) {
  const token = randomToken();
  const maxAge = config.sessionDays * 86400;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    sha256(token), userId, Math.floor(Date.now() / 1000) + maxAge,
  );
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: config.cookieSecure, maxAge: maxAge * 1000, path: "/",
  });
}

export function destroySession(db, req, res) {
  const token = readCookie(req, COOKIE);
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
  res.clearCookie(COOKIE, { path: "/", httpOnly: true, sameSite: "lax", secure: config.cookieSecure });
}

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** Coloca req.user e req.business quando há sessão válida. */
export function loadSession(db) {
  const find = db.prepare(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  );
  const findBusiness = db.prepare("SELECT * FROM businesses WHERE owner_id = ?");
  const firstUser = db.prepare("SELECT MIN(id) AS id FROM users");
  return (req, _res, next) => {
    const token = readCookie(req, COOKIE);
    if (token) {
      const user = find.get(sha256(token), Math.floor(Date.now() / 1000));
      if (user) {
        // A primeira conta criada no sistema é a da dona da plataforma.
        req.user = { ...user, platformOwner: firstUser.get().id === user.id };
        req.business = findBusiness.get(user.id);
      }
    }
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user || !req.business) return res.status(401).json({ error: "Faça login para continuar." });
  next();
}

export function destroyAllSessions(db, userId) {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export const isAdmin = (user) => !!user && (user.platformOwner === true || config.adminEmails.includes(String(user.email).toLowerCase()));

export function requireAdmin(req, res, next) {
  if (!isAdmin(req.user)) return res.status(404).json({ error: "Rota não encontrada." });
  next();
}

export function purgeExpiredSessions(db) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Math.floor(Date.now() / 1000));
  db.prepare("DELETE FROM password_resets WHERE expires_at <= ?").run(Math.floor(Date.now() / 1000));
}
