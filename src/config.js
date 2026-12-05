// Configuração lida das variáveis de ambiente (veja .env.example).
const env = process.env;

export const config = {
  port: Number(env.PORT) || 3000,
  databaseFile: env.DATABASE_FILE || "data/agenda.db",
  isProduction: env.NODE_ENV === "production",
  // Em produção atrás de HTTPS o cookie de sessão deve ser "Secure".
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : env.NODE_ENV === "production",
  // Quantos proxies confiáveis existem na frente do app (Render, Railway, Nginx...).
  trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) : 0,
  sessionDays: Number(env.SESSION_DAYS) || 30,
  defaultTimezone: env.DEFAULT_TIMEZONE || "America/Sao_Paulo",
};
