import crypto from "node:crypto";
import { config } from "./config.js";

const DAY = 86400;
const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * Situação da assinatura de um negócio.
 *  - trial:    em teste grátis até trial_ends_at
 *  - active:   pagando; acesso até paid_until (+ tolerância)
 *  - past_due: mensalidade vencida; acesso só durante a tolerância
 *  - canceled: cancelou; acesso até o fim do período já pago
 *  - comp:     cortesia (definida pelo administrador), nunca expira
 */
export function accessState(biz, plan = config.plan, at = nowSec()) {
  const status = biz.plan_status || "trial";
  if (status === "comp") return { status, active: true, until: null, daysLeft: null };
  let until = null;
  if (status === "trial") until = biz.trial_ends_at;
  else if (biz.paid_until) until = biz.paid_until + plan.graceDays * DAY;
  // Quem pagou e voltou a ficar em teste (não deveria acontecer) ainda usa o período pago.
  if (status === "trial" && biz.paid_until && biz.paid_until > (until || 0)) until = biz.paid_until;
  const active = !!until && at < until;
  const daysLeft = until ? Math.max(0, Math.ceil((until - at) / DAY)) : 0;
  return { status, active, until, daysLeft };
}

export function billingOut(biz, plan = config.plan) {
  const s = accessState(biz, plan);
  return {
    status: s.status,
    active: s.active,
    daysLeft: s.daysLeft,
    until: s.until ? new Date(s.until * 1000).toISOString() : null,
    trialEndsAt: biz.trial_ends_at ? new Date(biz.trial_ends_at * 1000).toISOString() : null,
    paidUntil: biz.paid_until ? new Date(biz.paid_until * 1000).toISOString() : null,
    subscribed: !!biz.asaas_subscription_id && s.status !== "canceled",
    invoiceUrl: biz.invoice_url || null,
    document: biz.billing_document ? biz.billing_document.replace(/^(\d{3})\d+(\d{2})$/, "$1•••••$2") : "",
    plan: { name: plan.name, price: plan.priceCents / 100, trialDays: plan.trialDays, graceDays: plan.graceDays },
    configured: !!config.asaas.apiKey,
  };
}

/** Contas antigas, de antes da cobrança, ganham o período de teste a partir de agora. */
export function backfillTrials(db, plan = config.plan) {
  db.prepare("UPDATE businesses SET trial_ends_at = ? WHERE trial_ends_at IS NULL").run(nowSec() + plan.trialDays * DAY);
}

// ---------- validação de CPF/CNPJ (o Asaas exige um dos dois) ----------
export function validCpf(c) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (len) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(c[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
export function validCnpj(c) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((a, wi, i) => a + Number(c[i]) * wi, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
export const validDocument = (d) => validCpf(d) || validCnpj(d);

// ---------- cliente da API do Asaas ----------
export class AsaasError extends Error {}

export function createAsaas({ apiKey, baseUrl } = config.asaas, fetchImpl = fetch) {
  if (!apiKey) return null;
  async function call(method, path, body) {
    const res = await fetchImpl(baseUrl + path, {
      method,
      headers: { access_token: apiKey, "content-type": "application/json", "user-agent": "agenda-online" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.errors?.[0]?.description || `Asaas respondeu ${res.status}`;
      throw new AsaasError(msg);
    }
    return data;
  }
  return {
    createCustomer: (c) => call("POST", "/customers", c),
    updateCustomer: (id, c) => call("PUT", `/customers/${id}`, c),
    createSubscription: (s) => call("POST", "/subscriptions", s),
    getSubscription: (id) => call("GET", `/subscriptions/${id}`),
    cancelSubscription: (id) => call("DELETE", `/subscriptions/${id}`),
    subscriptionPayments: (id) => call("GET", `/subscriptions/${id}/payments?limit=10`),
  };
}

const ymdUtc = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

/**
 * Cria (ou reaproveita) o cliente e a assinatura no Asaas e devolve o link da fatura,
 * onde o assinante paga por Pix, boleto ou cartão.
 * Quem assina durante o teste só paga a primeira mensalidade quando o teste acaba.
 */
export async function subscribe(db, asaas, biz, user, document, plan = config.plan) {
  if (!asaas) throw new AsaasError("A cobrança ainda não está configurada. Fale com o suporte.");
  let customerId = biz.asaas_customer_id;
  const customer = { name: biz.name, email: user.email, cpfCnpj: document, externalReference: `biz-${biz.id}` };
  if (customerId) await asaas.updateCustomer(customerId, customer);
  else customerId = (await asaas.createCustomer(customer)).id;
  db.prepare("UPDATE businesses SET asaas_customer_id = ?, billing_document = ? WHERE id = ?").run(customerId, document, biz.id);

  let subId = biz.asaas_subscription_id;
  if (subId) {
    const sub = await asaas.getSubscription(subId).catch(() => null);
    if (!sub || sub.deleted || sub.status === "INACTIVE") subId = null;
  }
  if (!subId) {
    const start = Math.max(nowSec(), biz.plan_status === "trial" ? biz.trial_ends_at || 0 : 0, biz.paid_until || 0);
    const sub = await asaas.createSubscription({
      customer: customerId,
      billingType: "UNDEFINED", // o assinante escolhe Pix, boleto ou cartão na fatura
      value: plan.priceCents / 100,
      nextDueDate: ymdUtc(start),
      cycle: "MONTHLY",
      description: `${config.brand.name}: ${plan.name}`,
      externalReference: `biz-${biz.id}`,
    });
    subId = sub.id;
    db.prepare("UPDATE businesses SET asaas_subscription_id = ?, plan_status = CASE WHEN plan_status = 'canceled' THEN 'active' ELSE plan_status END WHERE id = ?")
      .run(subId, biz.id);
  }
  const payments = await asaas.subscriptionPayments(subId);
  const open = (payments.data || []).find((p) => ["PENDING", "OVERDUE"].includes(p.status));
  const invoiceUrl = open?.invoiceUrl || "";
  db.prepare("UPDATE businesses SET invoice_url = ? WHERE id = ?").run(invoiceUrl, biz.id);
  return { invoiceUrl };
}

export async function cancelSubscription(db, asaas, biz) {
  if (biz.asaas_subscription_id && asaas) await asaas.cancelSubscription(biz.asaas_subscription_id);
  db.prepare("UPDATE businesses SET plan_status = CASE WHEN plan_status = 'comp' THEN 'comp' WHEN plan_status = 'trial' THEN 'trial' ELSE 'canceled' END, asaas_subscription_id = NULL, invoice_url = '' WHERE id = ?")
    .run(biz.id);
}

/** Soma um mês a uma data "AAAA-MM-DD" e devolve o fim desse dia (UTC) em segundos. */
export function periodEnd(dueDate) {
  const [y, m, d] = dueDate.split("-").map(Number);
  const t = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return Math.floor(t.getTime() / 1000) + DAY - 1;
}

export function webhookTokenOk(received, expected = config.asaas.webhookToken) {
  if (!expected) return false;
  const a = Buffer.from(String(received || ""));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Processa um aviso (webhook) do Asaas. Cada evento é registrado uma vez só,
 * então reenvios do Asaas não contam em dobro.
 */
export function handleAsaasEvent(db, body) {
  const event = String(body?.event || "");
  const p = body?.payment || {};
  const sub = body?.subscription || {};
  const subId = p.subscription || sub.id || null;
  const customerId = p.customer || sub.customer || null;
  const biz =
    (subId && db.prepare("SELECT * FROM businesses WHERE asaas_subscription_id = ?").get(subId)) ||
    (customerId && db.prepare("SELECT * FROM businesses WHERE asaas_customer_id = ?").get(customerId)) ||
    null;
  const dedupe = body?.id ? String(body.id) : `${event}:${p.id || sub.id || ""}:${p.status || sub.status || ""}`;

  return db.transaction(() => {
    const inserted = db.prepare("INSERT OR IGNORE INTO billing_events (dedupe_key, business_id, event, payload) VALUES (?, ?, ?, ?)")
      .run(dedupe, biz?.id ?? null, event, JSON.stringify(body).slice(0, 20000));
    if (!inserted.changes) return { ignored: "duplicado" };
    if (!biz) return { ignored: "negócio não encontrado" };
    // Uma assinatura antiga, já substituída, não mexe na situação atual.
    if (subId && biz.asaas_subscription_id && subId !== biz.asaas_subscription_id) return { ignored: "assinatura antiga" };

    switch (event) {
      case "PAYMENT_CONFIRMED":
      case "PAYMENT_RECEIVED": {
        const end = p.dueDate ? periodEnd(p.dueDate) : nowSec() + 31 * DAY;
        db.prepare(
          `UPDATE businesses SET paid_until = MAX(COALESCE(paid_until, 0), ?), invoice_url = '',
             plan_status = CASE WHEN plan_status IN ('comp', 'canceled') THEN plan_status ELSE 'active' END WHERE id = ?`,
        ).run(end, biz.id);
        return { ok: true, paidUntil: end };
      }
      case "PAYMENT_CREATED":
      case "PAYMENT_UPDATED":
        if (p.invoiceUrl && ["PENDING", "OVERDUE"].includes(p.status)) db.prepare("UPDATE businesses SET invoice_url = ? WHERE id = ?").run(p.invoiceUrl, biz.id);
        return { ok: true };
      case "PAYMENT_OVERDUE":
        db.prepare("UPDATE businesses SET plan_status = 'past_due', invoice_url = COALESCE(NULLIF(?, ''), invoice_url) WHERE id = ? AND plan_status = 'active'")
          .run(p.invoiceUrl || "", biz.id);
        return { ok: true };
      case "SUBSCRIPTION_DELETED":
      case "SUBSCRIPTION_INACTIVATED":
        db.prepare("UPDATE businesses SET plan_status = CASE WHEN plan_status = 'comp' THEN 'comp' WHEN plan_status = 'trial' THEN 'trial' ELSE 'canceled' END, asaas_subscription_id = NULL, invoice_url = '' WHERE id = ?")
          .run(biz.id);
        return { ok: true };
      default:
        return { ignored: "evento sem ação" };
    }
  })();
}
