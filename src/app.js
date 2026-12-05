import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSession } from "./auth.js";
import { config } from "./config.js";
import { authRoutes } from "./routes/auth.js";
import { ownerRoutes } from "./routes/owner.js";
import { publicRoutes } from "./routes/public.js";
import { sameOriginJson, securityHeaders } from "./security.js";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const page = (name) => (_req, res) => res.sendFile(path.join(publicDir, name));

export function createApp(db) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(securityHeaders);

  // ---- API ----
  const api = express.Router();
  api.use(express.json({ limit: "20kb" }));
  api.use(sameOriginJson);
  api.use(loadSession(db));
  api.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  api.get("/health", (_req, res) => res.json({ ok: true }));
  api.use("/auth", authRoutes(db));
  api.use("/public", publicRoutes(db));
  api.use("/", ownerRoutes(db));
  api.use((_req, res) => res.status(404).json({ error: "Rota não encontrada." }));
  app.use("/api", api);

  // ---- páginas ----
  app.get("/", page("index.html"));
  app.get("/painel", page("painel.html"));
  app.get("/b/:slug", page("agendar.html"));
  app.get("/reserva/:token", page("reserva.html"));
  app.use(express.static(publicDir, { index: false, maxAge: config.isProduction ? "1h" : 0 }));
  app.use((_req, res) => res.status(404).sendFile(path.join(publicDir, "404.html")));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "JSON inválido." });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Dados grandes demais." });
    console.error(err);
    res.status(500).json({ error: "Erro interno. Tente novamente." });
  });

  return app;
}
