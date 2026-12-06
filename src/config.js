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
  // Endereço público do site, usado no link do lembrete (ex.: https://agenda.seudominio.com.br)
  publicUrl: (env.PUBLIC_URL || "").replace(/\/+$/, ""),
  // WhatsApp Cloud API (Meta). Sem token, os lembretes ficam no painel para envio manual.
  whatsapp: {
    token: env.WHATSAPP_TOKEN || "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "",
    template: env.WHATSAPP_TEMPLATE || "lembrete_agendamento",
    language: env.WHATSAPP_TEMPLATE_LANG || "pt_BR",
    apiVersion: env.WHATSAPP_API_VERSION || "v21.0",
  },

  // Marca do produto: aparece em todas as páginas, nos e-mails e nos termos.
  brand: {
    name: env.BRAND_NAME || "Agenda Online",
    color: /^#[0-9a-f]{6}$/i.test(env.BRAND_COLOR || "") ? env.BRAND_COLOR : "#2430d6",
    accent: /^#[0-9a-f]{6}$/i.test(env.BRAND_ACCENT || "") ? env.BRAND_ACCENT : "#ff5a3c",
    supportEmail: env.SUPPORT_EMAIL || "",
    supportWhatsapp: env.SUPPORT_WHATSAPP || "",
    instagram: env.BRAND_INSTAGRAM || "",
    // Dados de quem vende o serviço, exigidos nos termos e na política de privacidade.
    legalName: env.LEGAL_NAME || "",
    legalDocument: env.LEGAL_DOCUMENT || "",
    legalCity: env.LEGAL_CITY || "",
  },

  // Plano mensal.
  plan: {
    name: env.PLAN_NAME || "Plano mensal",
    priceCents: Math.round(Number(String(env.PLAN_PRICE || "39.90").replace(",", ".")) * 100) || 3990,
    trialDays: env.TRIAL_DAYS != null && env.TRIAL_DAYS !== "" ? Math.max(0, Number(env.TRIAL_DAYS)) : 14,
    // Dias de tolerância depois do vencimento antes de a agenda ser pausada.
    graceDays: env.GRACE_DAYS != null && env.GRACE_DAYS !== "" ? Math.max(0, Number(env.GRACE_DAYS)) : 3,
  },

  // Asaas: cobrança da mensalidade. Sem chave, o botão de assinar avisa que a cobrança não está configurada.
  asaas: {
    apiKey: env.ASAAS_API_KEY || "",
    baseUrl: env.ASAAS_ENV === "production" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3",
    webhookToken: env.ASAAS_WEBHOOK_TOKEN || "",
  },

  // E-mail (recuperação de senha). Funciona com qualquer SMTP: Hostinger, Brevo, Resend, Gmail...
  smtp: {
    host: env.SMTP_HOST || "",
    port: Number(env.SMTP_PORT) || 587,
    user: env.SMTP_USER || "",
    pass: env.SMTP_PASS || "",
    from: env.MAIL_FROM || env.SMTP_USER || "",
  },

  // E-mails com acesso ao painel de administração (separados por vírgula).
  adminEmails: (env.ADMIN_EMAILS || "").split(/[,;\s]+/).map((e) => e.replace(/["']/g, "").trim().toLowerCase()).filter(Boolean),
};
