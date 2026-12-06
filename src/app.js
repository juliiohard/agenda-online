import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSession } from "./auth.js";
import { brandCss, pageRenderer } from "./brand.js";
import { config } from "./config.js";
import { adminRoutes } from "./routes/admin.js";
import { authRoutes } from "./routes/auth.js";
import { asaasWebhook, billingRoutes } from "./routes/billing.js";
import { ownerRoutes } from "./routes/owner.js";
import { publicRoutes } from "./routes/public.js";
import { sameOriginJson, securityHeaders } from "./security.js";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

export function createApp(db, { asaas = null, mailer = null } = {}) {
  const app = express();
  const page = pageRenderer(publicDir);
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(securityHeaders);

  // ---- avisos do Asaas (vêm de fora do site, sem cookie) ----
  app.post("/api/webhooks/asaas", express.json({ limit: "200kb" }), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, asaasWebhook(db));

  // ---- API ----
  const api = express.Router();
  api.use(express.json({ limit: "20kb" }));
  api.use(sameOriginJson);
  api.use(loadSession(db));
  api.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  api.get("/health", (_req, res) => res.json({ ok: true }));
  api.use("/auth", authRoutes(db, { mailer }));
  api.use("/public", publicRoutes(db));
  api.use("/billing", billingRoutes(db, { asaas }));
  api.use("/admin", adminRoutes(db));
  api.use("/", ownerRoutes(db));
  api.use((_req, res) => res.status(404).json({ error: "Rota não encontrada." }));
  app.use("/api", api);

  // ---- páginas ----
  app.get("/brand.css", (_req, res) => res.type("css").set("Cache-Control", "public, max-age=300").send(brandCss()));
  app.get("/", page("index.html"));
  app.get(["/cadastro", "/entrar"], page("conta.html"));
  app.get("/esqueci-senha", page("esqueci-senha.html"));
  app.get("/redefinir-senha", page("redefinir-senha.html"));
  app.get("/termos", page("termos.html"));
  app.get("/privacidade", page("privacidade.html"));
  app.get("/painel", page("painel.html"));
  app.get("/admin", page("admin.html"));
  app.get("/b/:slug", page("agendar.html"));
  app.get("/reserva/:token", page("reserva.html"));
  app.use((req, res, next) => (/\.html$/.test(req.path) ? res.redirect(301, req.path.replace(/(index)?\.html$/, "")) : next()));
  // JS e CSS são conferidos a cada visita (ETag): depois de um deploy, ninguém fica com a versão antiga.
  app.use(express.static(publicDir, {
    index: false,
    maxAge: config.isProduction ? "1h" : 0,
    setHeaders: (res, file) => { if (/\.(js|css)$/.test(file)) res.setHeader("Cache-Control", "no-cache"); },
  }));
  app.use(page("404.html", 404));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "JSON inválido." });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Dados grandes demais." });
    console.error(err);
    res.status(500).json({ error: "Erro interno. Tente novamente." });
  });

  return app;
}
