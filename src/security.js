// Proteções simples, sem dependências externas.

/** Cabeçalhos de segurança para todas as respostas. */
export function securityHeaders(_req, res, next) {
  res.set({
    "Content-Security-Policy": [
      "default-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'",
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
}

/**
 * Contra CSRF: pedidos que alteram dados precisam ser JSON e, se o navegador
 * mandar Origin, ela tem de ser este mesmo site. Somado ao cookie SameSite=Lax.
 */
export function sameOriginJson(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  // POST precisa ser JSON (formulários de outros sites não conseguem enviar JSON).
  // PUT/DELETE já exigem autorização prévia do navegador (CORS); DELETE pode vir sem corpo.
  const hasBody = Number(req.get("content-length") || 0) > 0 || req.get("transfer-encoding");
  if ((req.method === "POST" || hasBody) && !req.is("application/json")) {
    return res.status(415).json({ error: "Envie os dados como JSON." });
  }
  const origin = req.get("origin");
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.get("host")) return res.status(403).json({ error: "Origem não permitida." });
  }
  next();
}

/** Limite de tentativas por IP numa janela de tempo (memória do processo). */
export function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    let h = hits.get(key);
    if (!h || h.reset <= now) hits.set(key, (h = { count: 0, reset: now + windowMs }));
    if (++h.count > max) {
      res.set("Retry-After", String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: message || "Muitas tentativas. Aguarde um pouco e tente de novo." });
    }
    next();
  };
}
