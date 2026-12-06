import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

// A configuração é lida ao importar, então as variáveis vêm antes.
Object.assign(process.env, {
  ADMIN_EMAILS: "dona@exemplo.com",
  ASAAS_WEBHOOK_TOKEN: "token-do-webhook-123",
  ASAAS_API_KEY: "chave-falsa",
  BRAND_NAME: "Marca <Teste>",
  BRAND_COLOR: "#aa3366",
  PLAN_PRICE: "49,90",
  TRIAL_DAYS: "14",
  GRACE_DAYS: "3",
});
const { createApp } = await import("../src/app.js");
const { openDatabase } = await import("../src/db.js");
const billing = await import("../src/billing.js");
const { renderTemplate, brandValues, brandCss } = await import("../src/brand.js");

let server, base, db;
const sent = [];
const mailer = { send: async (m) => { sent.push(m); } };

/** Asaas de mentira: guarda as chamadas e responde como a API real. */
const calls = [];
const fakeFetch = async (url, opts) => {
  const path = url.replace("https://api-sandbox.asaas.com/v3", "");
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ method: opts.method, path, body, key: opts.headers.access_token });
  const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
  if (opts.method === "POST" && path === "/customers") return json(200, { id: "cus_1" });
  if (opts.method === "PUT" && path.startsWith("/customers/")) return json(200, { id: "cus_1" });
  if (opts.method === "POST" && path === "/subscriptions") {
    if (body.customer === "cus_erro") return json(400, { errors: [{ description: "CPF inválido no Asaas" }] });
    return json(200, { id: "sub_1", status: "ACTIVE" });
  }
  if (opts.method === "GET" && path === "/subscriptions/sub_1") return json(200, { id: "sub_1", status: "ACTIVE" });
  if (opts.method === "GET" && path.startsWith("/subscriptions/sub_1/payments")) {
    return json(200, { data: [{ id: "pay_1", status: "PENDING", invoiceUrl: "https://sandbox.asaas.com/i/pay_1" }] });
  }
  if (opts.method === "DELETE" && path === "/subscriptions/sub_1") return json(200, { deleted: true });
  return json(404, { errors: [{ description: "não encontrado" }] });
};

before(async () => {
  db = openDatabase(":memory:");
  server = createApp(db, { asaas: billing.createAsaas({ apiKey: "chave-falsa", baseUrl: "https://api-sandbox.asaas.com/v3" }, fakeFetch), mailer }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = "";
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data };
  };
}
const signup = (c, email, businessName, extra = {}) =>
  c("POST", "/api/auth/signup", { name: "Pessoa", email, password: "senha-forte-9", businessName, acceptTerms: true, ...extra });
const bizOf = (slug) => db.prepare("SELECT * FROM businesses WHERE slug = ?").get(slug);
const now = () => Math.floor(Date.now() / 1000);
const hook = (body, token = "token-do-webhook-123") =>
  fetch(base + "/api/webhooks/asaas", { method: "POST", headers: { "content-type": "application/json", "asaas-access-token": token }, body: JSON.stringify(body) });

test("CPF e CNPJ: dígitos verificadores", () => {
  assert.ok(billing.validCpf("52998224725"));
  assert.ok(!billing.validCpf("52998224724"));
  assert.ok(!billing.validCpf("11111111111"));
  assert.ok(billing.validCnpj("11222333000181"));
  assert.ok(!billing.validCnpj("11222333000180"));
  assert.ok(billing.validDocument("11222333000181"));
});

test("situação do plano: teste, tolerância, cortesia", () => {
  const plan = { graceDays: 3 };
  const t = 1_000_000;
  assert.equal(billing.accessState({ plan_status: "trial", trial_ends_at: t + 10 }, plan, t).active, true);
  assert.equal(billing.accessState({ plan_status: "trial", trial_ends_at: t - 1 }, plan, t).active, false);
  assert.equal(billing.accessState({ plan_status: "past_due", paid_until: t - 2 * 86400 }, plan, t).active, true);
  assert.equal(billing.accessState({ plan_status: "past_due", paid_until: t - 4 * 86400 }, plan, t).active, false);
  assert.equal(billing.accessState({ plan_status: "comp" }, plan, t).active, true);
  assert.equal(billing.periodEnd("2026-01-31"), Date.UTC(2026, 1, 28) / 1000 + 86399);
});

test("marca: textos escapados e cores", async () => {
  assert.equal(renderTemplate("<b>{{brand.name}}</b> {{plan.price}} {{desconhecido}}"), `<b>Marca &lt;Teste&gt;</b> ${brandValues()["plan.price"]} {{desconhecido}}`);
  assert.match(brandValues()["plan.price"], /49,90/);
  assert.match(brandCss(), /#aa3366/);
  const home = await (await fetch(base + "/")).text();
  assert.match(home, /Marca &lt;Teste&gt;/);
  assert.doesNotMatch(home, /\{\{/);
  for (const p of ["/cadastro", "/entrar", "/termos", "/privacidade", "/esqueci-senha", "/redefinir-senha", "/admin"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(await r.text(), /\{\{/, p);
  }
  // Dados legais não informados aparecem como campo a preencher, nunca inventados.
  assert.match(await (await fetch(base + "/termos")).text(), /defina LEGAL_NAME/);
  assert.equal((await fetch(base + "/nao-existe")).status, 404);
});

describe("cadastro com teste grátis", () => {
  test("exige aceitar os termos", async () => {
    const r = await client()("POST", "/api/auth/signup", { name: "Ana", email: "semtermo@exemplo.com", password: "senha-forte-9", businessName: "Sem Termo" });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Termos/);
  });

  test("conta nova começa em teste", async () => {
    const c = client();
    assert.equal((await signup(c, "teste@exemplo.com", "Studio Teste")).status, 201);
    const me = await c("GET", "/api/auth/me");
    assert.equal(me.data.billing.status, "trial");
    assert.equal(me.data.billing.active, true);
    assert.equal(me.data.billing.daysLeft, 14);
    assert.equal(me.data.billing.plan.price, 49.9);
    assert.equal(me.data.isAdmin, true); // primeira conta do sistema = dona da plataforma
    const outra = client();
    await signup(outra, "segunda@exemplo.com", "Studio Segundo");
    assert.equal((await outra("GET", "/api/auth/me")).data.isAdmin, false);
    assert.ok(db.prepare("SELECT terms_accepted_at FROM users WHERE email = ?").get("teste@exemplo.com").terms_accepted_at);
  });
});

describe("assinatura e avisos do Asaas", () => {
  const c = client();
  before(async () => { await signup(c, "assina@exemplo.com", "Nail Assina"); });

  test("recusa documento inválido", async () => {
    const r = await c("POST", "/api/billing/subscribe", { document: "123.456.789-00" });
    assert.equal(r.status, 400);
  });

  test("assina: cria cliente e assinatura com a 1ª cobrança no fim do teste", async () => {
    calls.length = 0;
    const r = await c("POST", "/api/billing/subscribe", { document: "529.982.247-25" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.invoiceUrl, "https://sandbox.asaas.com/i/pay_1");
    assert.equal(r.data.subscribed, true);
    assert.equal(r.data.document, "529•••••25");
    const sub = calls.find((x) => x.path === "/subscriptions" && x.method === "POST");
    assert.equal(sub.body.value, 49.9);
    assert.equal(sub.body.cycle, "MONTHLY");
    assert.equal(sub.body.customer, "cus_1");
    const b = bizOf("nail-assina");
    assert.equal(sub.body.nextDueDate, new Date(b.trial_ends_at * 1000).toISOString().slice(0, 10));
    assert.equal(calls[0].key, "chave-falsa");
    assert.equal(b.asaas_subscription_id, "sub_1");
  });

  test("webhook exige o token", async () => {
    assert.equal((await hook({ event: "PAYMENT_RECEIVED" }, "errado")).status, 401);
    assert.equal((await hook({ event: "PAYMENT_RECEIVED" }, "")).status, 401);
  });

  test("pagamento confirmado ativa e libera até o fim do período; reenvio não conta em dobro", async () => {
    const ev = { id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1", subscription: "sub_1", customer: "cus_1", dueDate: "2027-01-10", status: "RECEIVED" } };
    const r = await hook(ev);
    assert.equal(r.status, 200);
    let b = bizOf("nail-assina");
    assert.equal(b.plan_status, "active");
    assert.equal(b.paid_until, billing.periodEnd("2027-01-10"));
    assert.equal(b.invoice_url, "");
    const again = await (await hook(ev)).json();
    assert.equal(again.ignored, "duplicado");
    b = bizOf("nail-assina");
    assert.equal(b.paid_until, billing.periodEnd("2027-01-10"));
  });

  test("vencida vira em atraso; assinatura apagada vira cancelada", async () => {
    await hook({ id: "evt_2", event: "PAYMENT_OVERDUE", payment: { id: "pay_2", subscription: "sub_1", status: "OVERDUE", invoiceUrl: "https://sandbox.asaas.com/i/pay_2" } });
    let b = bizOf("nail-assina");
    assert.equal(b.plan_status, "past_due");
    assert.equal(b.invoice_url, "https://sandbox.asaas.com/i/pay_2");
    await hook({ id: "evt_3", event: "SUBSCRIPTION_DELETED", subscription: { id: "sub_1", customer: "cus_1" } });
    b = bizOf("nail-assina");
    assert.equal(b.plan_status, "canceled");
    assert.equal(b.asaas_subscription_id, null);
  });

  test("cancelar pelo painel chama o Asaas", async () => {
    const c2 = client();
    await signup(c2, "cancela@exemplo.com", "Lash Cancela");
    await c2("POST", "/api/billing/subscribe", { document: "11222333000181" });
    calls.length = 0;
    const r = await c2("POST", "/api/billing/cancel", {});
    assert.equal(r.status, 200);
    assert.ok(calls.some((x) => x.method === "DELETE" && x.path === "/subscriptions/sub_1"));
    assert.equal(r.data.subscribed, false);
    assert.equal(r.data.status, "trial"); // ainda dentro do teste
  });

  test("erro do Asaas vira mensagem clara", async () => {
    const c3 = client();
    await signup(c3, "erro@exemplo.com", "Erro Studio");
    db.prepare("UPDATE businesses SET asaas_customer_id = 'cus_erro' WHERE slug = 'erro-studio'").run();
    const r = await c3("POST", "/api/billing/subscribe", { document: "52998224725" });
    assert.equal(r.status, 502);
    assert.match(r.data.error, /CPF inválido no Asaas/);
  });
});

describe("agenda pausada sem pagamento", () => {
  const c = client();
  let svc;
  before(async () => {
    await signup(c, "pausa@exemplo.com", "Studio Pausa");
    svc = (await c("GET", "/api/services")).data[0];
  });

  test("teste vencido: página avisa e não aceita agendamento; o painel continua", async () => {
    db.prepare("UPDATE businesses SET trial_ends_at = ? WHERE slug = 'studio-pausa'").run(now() - 60);
    const pub = client();
    const info = await pub("GET", "/api/public/b/studio-pausa");
    assert.equal(info.status, 200);
    assert.equal(info.data.available, false);
    assert.equal(info.data.services.length, 0);
    assert.equal((await pub("GET", `/api/public/b/studio-pausa/availability?serviceId=${svc.id}`)).status, 403);
    const book = await pub("POST", "/api/public/b/studio-pausa/bookings", { serviceId: svc.id, date: "2027-01-10", time: "10:00", name: "Cli", phone: "11912345678" });
    assert.equal(book.status, 403);
    assert.equal(book.data.unavailable, true);
    assert.equal((await c("GET", "/api/services")).status, 200);
    const me = await c("GET", "/api/auth/me");
    assert.equal(me.data.billing.active, false);
  });

  test("pagamento reabre a página", async () => {
    db.prepare("UPDATE businesses SET plan_status = 'active', paid_until = ? WHERE slug = 'studio-pausa'").run(now() + 86400);
    assert.equal((await client()("GET", "/api/public/b/studio-pausa")).data.available, true);
  });
});

describe("administração", () => {
  const admin = client();
  before(async () => { await signup(admin, "dona@exemplo.com", "Salão da Dona"); });

  test("só e-mails de ADMIN_EMAILS entram", async () => {
    const other = client();
    await signup(other, "intrusa@exemplo.com", "Intrusa");
    assert.equal((await other("GET", "/api/admin/businesses")).status, 404);
    assert.equal((await client()("GET", "/api/admin/businesses")).status, 404);
    const r = await admin("GET", "/api/admin/businesses");
    assert.equal(r.status, 200);
    assert.ok(r.data.summary.total >= 2);
    assert.ok(r.data.businesses.some((b) => b.ownerEmail === "intrusa@exemplo.com"));
    assert.equal((await admin("GET", "/api/auth/me")).data.isAdmin, true);
  });

  test("cortesia e mais dias de teste", async () => {
    const id = bizOf("salao-da-dona").id;
    let r = await admin("POST", `/api/admin/businesses/${id}`, { action: "comp", value: true });
    assert.equal(r.data.status, "comp");
    assert.equal(r.data.active, true);
    const sub = await admin("POST", "/api/billing/subscribe", { document: "52998224725" });
    assert.equal(sub.status, 400); // cortesia não assina
    r = await admin("POST", `/api/admin/businesses/${id}`, { action: "comp", value: false });
    assert.equal(r.data.status, "trial");
    const before = bizOf("salao-da-dona").trial_ends_at;
    r = await admin("POST", `/api/admin/businesses/${id}`, { action: "extend_trial", days: 7 });
    assert.equal(bizOf("salao-da-dona").trial_ends_at, before + 7 * 86400);
    assert.equal((await admin("POST", `/api/admin/businesses/${id}`, { action: "apagar" })).status, 400);
  });

  test("gera link de nova senha", async () => {
    const uid = db.prepare("SELECT id FROM users WHERE email = 'intrusa@exemplo.com'").get().id;
    const r = await admin("POST", `/api/admin/users/${uid}/reset-link`, {});
    assert.match(r.data.link, /\/redefinir-senha#.{20,}/);
  });
});

describe("recuperação de senha", () => {
  test("manda o link por e-mail, troca a senha uma vez só e derruba as sessões antigas", async () => {
    const old = client();
    await signup(old, "esqueci@exemplo.com", "Studio Esqueci");
    sent.length = 0;
    const r = await client()("POST", "/api/auth/forgot", { email: "ESQUECI@exemplo.com" });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "esqueci@exemplo.com");
    const token = sent[0].text.match(/redefinir-senha#([\w-]+)/)[1];

    // E-mail que não existe recebe a mesma resposta, sem envio.
    const ghost = await client()("POST", "/api/auth/forgot", { email: "ninguem@exemplo.com" });
    assert.deepEqual(ghost.data, r.data);
    assert.equal(sent.length, 1);

    const c = client();
    assert.equal((await c("POST", "/api/auth/reset", { token, password: "nova-senha-123" })).status, 200);
    assert.equal((await c("GET", "/api/services")).status, 200);
    assert.equal((await old("GET", "/api/services")).status, 401);
    assert.equal((await client()("POST", "/api/auth/reset", { token, password: "outra-senha-123" })).status, 400);
    assert.equal((await client()("POST", "/api/auth/login", { email: "esqueci@exemplo.com", password: "nova-senha-123" })).status, 200);
  });

  test("troca de senha logada confere a senha atual", async () => {
    const c = client();
    await signup(c, "troca@exemplo.com", "Studio Troca");
    assert.equal((await c("POST", "/api/auth/password", { current: "errada", password: "nova-senha-123" })).status, 400);
    assert.equal((await c("POST", "/api/auth/password", { current: "senha-forte-9", password: "nova-senha-123" })).status, 200);
    assert.equal((await c("GET", "/api/services")).status, 200);
  });
});
