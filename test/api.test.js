import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db.js";
import { crc16, normalizePixKey, pixCopyPaste } from "../src/pix.js";
import { easter, nationalHolidays } from "../src/holidays.js";
import { createWhatsAppSender, reminderFields, reminderText, runReminders } from "../src/reminders.js";
import { slotsForDay } from "../src/slots.js";
import { addDays, nowIn, weekday } from "../src/time.js";

let server, base, db;

before(async () => {
  db = openDatabase(":memory:");
  server = createApp(db).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** Cliente HTTP mínimo que guarda o cookie de sessão. */
function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data, setCookie: set };
  };
}

const nextWeekday = (wd) => {
  const today = nowIn("America/Sao_Paulo").date;
  for (let i = 1; i <= 7; i++) if (weekday(addDays(today, i)) === wd) return addDays(today, i);
};

describe("conta e login", () => {
  const owner = client();

  test("cria conta com negócio, serviços padrão e cookie seguro", async () => {
    const r = await owner("POST", "/api/auth/signup", { name: "Ana", email: "ANA@exemplo.com", password: "senha-forte-1", businessName: "Salão da Ana", acceptTerms: true });
    assert.equal(r.status, 201);
    assert.match(r.setCookie, /HttpOnly/i);
    assert.match(r.setCookie, /SameSite=Lax/i);
    const me = await owner("GET", "/api/auth/me");
    assert.equal(me.data.user.email, "ana@exemplo.com");
    assert.equal(me.data.business.slug, "salao-da-ana");
    const services = await owner("GET", "/api/services");
    assert.equal(services.data.length, 2);
  });

  test("não aceita e-mail repetido nem senha curta", async () => {
    const c = client();
    assert.equal((await c("POST", "/api/auth/signup", { name: "X", email: "ana@exemplo.com", password: "outra-senha-1", businessName: "Outro", acceptTerms: true })).status, 400);
    assert.equal((await c("POST", "/api/auth/signup", { name: "Xu", email: "ana@exemplo.com", password: "outra-senha-1", businessName: "Outro", acceptTerms: true })).status, 409);
    assert.equal((await c("POST", "/api/auth/signup", { name: "Xu", email: "x@exemplo.com", password: "curta", businessName: "Outro", acceptTerms: true })).status, 400);
  });

  test("login errado falha; certo funciona; logout encerra a sessão", async () => {
    const c = client();
    assert.equal((await c("POST", "/api/auth/login", { email: "ana@exemplo.com", password: "errada" })).status, 401);
    assert.equal((await c("POST", "/api/auth/login", { email: "ana@exemplo.com", password: "senha-forte-1" })).status, 200);
    assert.equal((await c("GET", "/api/bookings?from=2026-01-01&to=2026-01-07")).status, 200);
    await c("POST", "/api/auth/logout", {});
    assert.equal((await c("GET", "/api/bookings?from=2026-01-01&to=2026-01-07")).status, 401);
  });

  test("painel exige login", async () => {
    assert.equal((await client()("GET", "/api/services")).status, 401);
  });

  test("rejeita pedido de outra origem e sem JSON", async () => {
    const res = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", origin: "https://malicioso.example" }, body: "{}" });
    assert.equal(res.status, 403);
    const res2 = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a" });
    assert.equal(res2.status, 415);
  });
});

describe("agendamento", () => {
  const owner = client();
  let service, slug;

  before(async () => {
    await owner("POST", "/api/auth/signup", { name: "Bia", email: "bia@exemplo.com", password: "senha-forte-2", businessName: "Barbearia Bia", acceptTerms: true });
    slug = (await owner("GET", "/api/business")).data.slug;
    db.prepare("UPDATE businesses SET cancel_notice_hours = 0 WHERE slug = ?").run(slug);
    service = (await owner("POST", "/api/services", { name: "Corte", duration: 30, price: 45, active: true })).data;
  });

  test("cliente vê horários livres e agenda sem conta; o mesmo horário não pode ser pego duas vezes", async () => {
    const pub = client();
    const info = await pub("GET", `/api/public/b/${slug}`);
    assert.ok(info.data.services.some((s) => s.id === service.id));
    const days = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data;
    const day = days.find((d) => d.slots.some((s) => s.ok));
    const slot = day.slots.find((s) => s.ok);
    const body = { serviceId: service.id, date: day.date, time: slot.time, name: "Carlos Lima", phone: "(11) 91234-5678" };
    const first = await pub("POST", `/api/public/b/${slug}/bookings`, body);
    assert.equal(first.status, 201);
    assert.ok(first.data.token);
    const second = await client()("POST", `/api/public/b/${slug}/bookings`, { ...body, name: "Outra Pessoa" });
    assert.equal(second.status, 409);

    // aparece no painel do dono, com os dados do cliente
    const list = await owner("GET", `/api/bookings?from=${day.date}&to=${day.date}`);
    assert.equal(list.data[0].clientName, "Carlos Lima");
    assert.equal(list.data[0].price, 45);

    // o horário some da disponibilidade pública
    const again = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data;
    assert.equal(again.find((d) => d.date === day.date).slots.find((s) => s.time === slot.time).ok, false);

    // a página pública do agendamento não expõe telefone
    const view = await pub("GET", `/api/public/bookings/${first.data.token}`);
    assert.equal(view.data.clientPhone, undefined);
    assert.equal(view.data.canCancel, true);

    // cliente cancela pelo link e o horário volta a ficar livre
    const cancel = await pub("POST", `/api/public/bookings/${first.data.token}/cancel`, {});
    assert.equal(cancel.data.status, "cancelled");
    assert.equal((await pub("POST", `/api/public/b/${slug}/bookings`, body)).status, 201);
  });

  test("valida telefone, fora do expediente e pausa do almoço", async () => {
    const pub = client();
    const monday = nextWeekday(1);
    const base = { serviceId: service.id, date: monday, name: "Teste Silva", phone: "11912345678" };
    assert.equal((await pub("POST", `/api/public/b/${slug}/bookings`, { ...base, time: "10:00", phone: "123" })).status, 400);
    assert.equal((await pub("POST", `/api/public/b/${slug}/bookings`, { ...base, time: "07:00" })).status, 409);
    assert.equal((await pub("POST", `/api/public/b/${slug}/bookings`, { ...base, time: "12:00" })).status, 409);
    assert.equal((await pub("POST", `/api/public/b/${slug}/bookings`, { ...base, time: "11:30" })).status, 201);
  });

  test("outro dono não vê nem cancela agendamentos alheios", async () => {
    const monday = nextWeekday(1);
    const mine = await owner("POST", "/api/bookings", { serviceId: service.id, date: monday, time: "15:00", name: "Cliente Fiel", phone: "" });
    assert.equal(mine.status, 201);
    const other = client();
    await other("POST", "/api/auth/signup", { name: "Cid", email: "cid@exemplo.com", password: "senha-forte-3", businessName: "Clínica Cid", acceptTerms: true });
    assert.equal((await other("POST", `/api/bookings/${mine.data.id}/cancel`, {})).status, 404);
    assert.equal((await other("GET", `/api/bookings?from=${monday}&to=${monday}`)).data.length, 0);
    assert.equal((await other("PUT", `/api/services/${service.id}`, { name: "x", duration: 30, price: 1, active: true })).status, 404);
  });

  test("dono altera configurações e o endereço público", async () => {
    const cur = (await owner("GET", "/api/business")).data;
    const r = await owner("PUT", "/api/business", { ...cur, depositPercent: 0, slug: "bia-barbearia", hours: { ...cur.hours, 0: ["10:00", "14:00"] }, lunch: null });
    assert.equal(r.status, 200);
    assert.equal(r.data.hours["0"][0], "10:00");
    assert.equal((await client()("GET", "/api/public/b/bia-barbearia")).status, 200);
    assert.equal((await owner("PUT", "/api/business", { ...r.data, slug: "salao-da-ana" })).status, 409);
  });
});

test("cálculo de horários respeita duração, conflitos e passado", () => {
  const biz = { step: 30, timezone: "America/Sao_Paulo", lunch_start: 720, lunch_end: 780, hours_json: JSON.stringify({ 1: [540, 660] }) };
  const date = "2030-01-07"; // segunda-feira
  const busy = [{ date, start_min: 600, end_min: 630 }];
  const slots = slotsForDay(biz, date, 60, busy, { now: { date: "2030-01-01", minutes: 0 } });
  assert.deepEqual(slots.map((s) => `${s.time}:${s.ok}`), ["09:00:true", "09:30:false", "10:00:false"]);
  assert.equal(slotsForDay(biz, "2030-01-06", 30, [], {}).length, 0); // domingo fechado
  const past = slotsForDay(biz, date, 30, [], { now: { date, minutes: 570 } });
  assert.equal(past.find((s) => s.time === "09:30").ok, false);
  assert.equal(past.find((s) => s.time === "10:00").ok, true);
});

describe("sinal via Pix", () => {
  const owner = client();
  let slug, service;

  before(async () => {
    await owner("POST", "/api/auth/signup", { name: "Gabi", email: "gabi@exemplo.com", password: "senha-forte-4", businessName: "Nail Gabi", acceptTerms: true });
    const cur = (await owner("GET", "/api/business")).data;
    assert.equal(cur.depositPercent, 15, "novas contas começam com sinal de 15%");
    // sem chave Pix não dá para cobrar sinal
    assert.equal((await owner("PUT", "/api/business", cur)).status, 400);
    assert.equal((await owner("PUT", "/api/business", { ...cur, pixKeyType: "cpf", pixKey: "123", pixName: "Gabi", pixCity: "Sao Paulo" })).status, 400);
    const ok = await owner("PUT", "/api/business", { ...cur, depositHoldMinutes: 60, pixKeyType: "telefone", pixKey: "(11) 98888-7777", pixName: "Gabrielly Souza", pixCity: "São Paulo", policy: "Sinal não reembolsável." });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.pixKey, "+5511988887777");
    slug = ok.data.slug;
    service = (await owner("POST", "/api/services", { name: "Alongamento em gel", duration: 120, price: 180, active: true })).data;
  });

  test("cliente recebe Pix de 15%, horário fica reservado e o dono confirma o sinal", async () => {
    const pub = client();
    const info = (await pub("GET", `/api/public/b/${slug}`)).data;
    assert.deepEqual(info.deposit, { percent: 15, holdMinutes: 60 });
    const day = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data.find((d) => d.slots.some((s) => s.ok));
    const slot = day.slots.find((s) => s.ok);
    const r = await pub("POST", `/api/public/b/${slug}/bookings`, { serviceId: service.id, date: day.date, time: slot.time, name: "Júlia Rocha", phone: "11977776666" });
    assert.equal(r.status, 201);
    assert.equal(r.data.status, "pending");
    assert.equal(r.data.payment.amount, 27);
    const code = r.data.payment.pixCode;
    assert.ok(code.startsWith("000201"));
    assert.ok(code.includes("0114+5511988887777"));
    assert.ok(code.includes("540527.00"));
    assert.equal(crc16(code.slice(0, -4)), code.slice(-4));

    // horário bloqueado enquanto aguarda o sinal
    assert.equal((await client()("POST", `/api/public/b/${slug}/bookings`, { serviceId: service.id, date: day.date, time: slot.time, name: "Outra Pessoa", phone: "11955554444" })).status, 409);

    const list = (await owner("GET", `/api/bookings?from=${day.date}&to=${day.date}`)).data;
    assert.equal(list[0].status, "pending");
    assert.equal(list[0].deposit, 27);
    const conf = await owner("POST", `/api/bookings/${list[0].id}/deposit`, {});
    assert.equal(conf.data.status, "confirmed");
    assert.ok(conf.data.depositPaidAt);
    const view = (await pub("GET", `/api/public/bookings/${r.data.token}`)).data;
    assert.equal(view.status, "confirmed");
    assert.equal(view.payment.paid, true);
    assert.equal(view.payment.pixCode, null);
  });

  test("sem pagamento no prazo, o horário é liberado; o dono ainda pode confirmar se estiver livre", async () => {
    const pub = client();
    const day = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data.filter((d) => d.slots.some((s) => s.ok)).at(-1);
    const slot = day.slots.filter((s) => s.ok).at(-1);
    const r = await pub("POST", `/api/public/b/${slug}/bookings`, { serviceId: service.id, date: day.date, time: slot.time, name: "Paula Dias", phone: "11933332222" });
    db.prepare("UPDATE bookings SET expires_at = ? WHERE cancel_token = ?").run(Math.floor(Date.now() / 1000) - 1, r.data.token);
    const again = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data.find((d) => d.date === day.date);
    assert.equal(again.slots.find((s) => s.time === slot.time).ok, true);
    assert.equal((await pub("GET", `/api/public/bookings/${r.data.token}`)).data.status, "expired");
    const id = (await owner("GET", `/api/bookings?from=${day.date}&to=${day.date}`)).data.find((b) => b.clientName === "Paula Dias").id;
    assert.equal((await owner("POST", `/api/bookings/${id}/deposit`, {})).data.status, "confirmed");
  });

  test("agendamento lançado pelo dono não cobra sinal", async () => {
    const monday = nextWeekday(1);
    const r = await owner("POST", "/api/bookings", { serviceId: service.id, date: monday, time: "14:00", name: "Cliente Balcão", phone: "" });
    assert.equal(r.data.status, "confirmed");
    assert.equal(r.data.deposit, 0);
  });
});

test("Pix: CRC e normalização de chaves", () => {
  assert.equal(crc16("123456789"), "29B1");
  assert.equal(normalizePixKey("cpf", "123.456.789-09"), "12345678909");
  assert.equal(normalizePixKey("email", "Gabi@Exemplo.com"), "gabi@exemplo.com");
  assert.equal(normalizePixKey("telefone", "+55 (21) 99999-0000"), "+5521999990000");
  assert.equal(normalizePixKey("aleatoria", "nao-e-uuid"), null);
  const code = pixCopyPaste({ key: "gabi@exemplo.com", name: "Gabrielly Souza Ãçõ", city: "São Paulo", amountCents: 1500, txid: "AG12" });
  assert.ok(code.includes("5919Gabrielly Souza Aco"));
  assert.ok(code.includes("6009Sao Paulo"));
  assert.ok(code.includes("62080504AG12"));
});

describe("folgas, feriados, antecedência e lembretes", () => {
  const owner = client();
  let slug, service, biz;

  before(async () => {
    await owner("POST", "/api/auth/signup", { name: "Dani", email: "dani@exemplo.com", password: "senha-forte-5", businessName: "Studio Dani", acceptTerms: true });
    const cur = (await owner("GET", "/api/business")).data;
    assert.equal(cur.cancelNoticeHours, 24);
    assert.equal(cur.reminderTime, "18:00");
    slug = (await owner("PUT", "/api/business", { ...cur, depositPercent: 0, cancelNoticeHours: 48 })).data.slug;
    service = (await owner("POST", "/api/services", { name: "Manicure", duration: 60, price: 40, active: true })).data;
    biz = db.prepare("SELECT * FROM businesses WHERE slug = ?").get(slug);
  });

  test("dia bloqueado some da agenda pública e o dono é avisado de quem já estava marcado", async () => {
    const monday = nextWeekday(1);
    await owner("POST", "/api/bookings", { serviceId: service.id, date: monday, time: "10:00", name: "Já Marcada", phone: "" });
    const blk = await owner("POST", "/api/blocks", { from: monday, to: monday, reason: "Folga" });
    assert.equal(blk.status, 201);
    assert.equal(blk.data.bookingsInside, 1);
    const days = (await client()("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data;
    assert.equal(days.find((d) => d.date === monday).slots.length, 0);
    const tryBook = await client()("POST", `/api/public/b/${slug}/bookings`, { serviceId: service.id, date: monday, time: "15:00", name: "Nova Cliente", phone: "11911112222" });
    assert.equal(tryBook.status, 409);
    assert.match(tryBook.data.error, /bloqueado/);
    assert.equal((await owner("POST", "/api/blocks", { from: monday, to: addDays(monday, -1) })).status, 400);
    assert.equal((await owner("DELETE", `/api/blocks/${blk.data.id}`)).status, 200);
    assert.ok((await client()("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data.find((d) => d.date === monday).slots.length > 0);
  });

  test("feriados nacionais são adicionados uma vez só", async () => {
    const first = await owner("POST", "/api/blocks/holidays", {});
    assert.ok(first.data.added.length >= 9);
    assert.ok(first.data.added.some((h) => h.name === "Natal"));
    assert.equal((await owner("POST", "/api/blocks/holidays", {})).data.added.length, 0);
  });

  test("cliente só cancela confirmados com a antecedência mínima", async () => {
    const pub = client();
    const days = (await pub("GET", `/api/public/b/${slug}/availability?serviceId=${service.id}`)).data.filter((d) => d.slots.some((s) => s.ok));
    const far = days.at(-1), slotFar = far.slots.filter((s) => s.ok).at(-1);
    const r = await pub("POST", `/api/public/b/${slug}/bookings`, { serviceId: service.id, date: far.date, time: slotFar.time, name: "Lia Moura", phone: "11922223333" });
    assert.equal(r.data.canCancel, true);
    // aproxima o agendamento para menos de 48h: não pode mais cancelar pelo link
    const now = nowIn("America/Sao_Paulo");
    db.prepare("UPDATE bookings SET date = ?, start_min = ?, end_min = ? WHERE cancel_token = ?").run(addDays(now.date, 1), 600, 660, r.data.token);
    const view = (await pub("GET", `/api/public/bookings/${r.data.token}`)).data;
    assert.equal(view.canCancel, false);
    const c = await pub("POST", `/api/public/bookings/${r.data.token}/cancel`, {});
    assert.equal(c.status, 409);
    assert.match(c.data.error, /48 horas/);
  });

  test("lembretes: só a partir das 18h do dia anterior, uma vez, e o erro é guardado", async () => {
    db.prepare("DELETE FROM bookings WHERE business_id = ?").run(biz.id);
    db.prepare("DELETE FROM blocks WHERE business_id = ?").run(biz.id);
    const at = new Date(Date.UTC(2030, 0, 7, 20, 30)); // 17:30 em São Paulo, segunda 07/01/2030
    const tomorrow = "2030-01-08";
    const ins = db.prepare(`INSERT INTO bookings (business_id, service_id, service_name, price_cents, date, start_min, end_min,
      client_name, client_phone, created_by, cancel_token, status) VALUES (?, ?, 'Manicure', 4000, ?, ?, ?, ?, ?, 'client', ?, ?)`);
    ins.run(biz.id, service.id, tomorrow, 600, 660, "Rita Alves", "(11) 94444-5555", "tok-rita", "confirmed");
    ins.run(biz.id, service.id, tomorrow, 720, 780, "Sem Sinal", "11966667777", "tok-pend", "pending");
    ins.run(biz.id, service.id, tomorrow, 840, 900, "Falha Envio", "11977778888", "tok-fail", "confirmed");

    const sent = [];
    const sender = { async send(to, f) { if (to.endsWith("78888")) throw new Error("número sem WhatsApp"); sent.push([to, f]); } };
    assert.deepEqual(await runReminders(db, sender, at), { sent: 0, failed: 0 });

    const at18 = new Date(Date.UTC(2030, 0, 7, 21, 0)); // 18:00 em São Paulo
    assert.deepEqual(await runReminders(db, sender, at18), { sent: 1, failed: 1 });
    assert.equal(sent[0][0], "5511944445555");
    assert.equal(sent[0][1].name, "Rita");
    assert.equal(sent[0][1].time, "10:00");
    assert.match(sent[0][1].date, /terça-feira, 8 de janeiro/);
    assert.equal(db.prepare("SELECT reminder_error FROM bookings WHERE cancel_token = 'tok-fail'").get().reminder_error, "número sem WhatsApp");

    // não reenvia para quem já recebeu; tenta de novo quem falhou, até 3 vezes
    await runReminders(db, sender, at18);
    await runReminders(db, sender, at18);
    assert.equal(sent.length, 1);
    assert.deepEqual(await runReminders(db, sender, at18), { sent: 0, failed: 0 });

    // envio manual: o painel recebe o texto pronto
    const text = reminderText(reminderFields(db.prepare("SELECT * FROM bookings WHERE cancel_token = 'tok-rita'").get(), biz, "https://agenda.exemplo"));
    assert.match(text, /^Olá, Rita! .*amanhã, terça-feira, 8 de janeiro, às 10:00, no Studio Dani\. Se precisar cancelar: https:\/\/agenda\.exemplo\/reserva\/tok-rita/);
    const reminders = (await owner("GET", "/api/reminders")).data;
    assert.ok(Array.isArray(reminders.items));
  });
});

test("feriados: Páscoa e lista nacional", () => {
  assert.equal(easter(2026), "2026-04-05");
  assert.equal(easter(2027), "2027-03-28");
  const h = nationalHolidays(2027);
  assert.equal(h.find((x) => x.name === "Sexta-feira Santa").date, "2027-03-26");
  assert.ok(h.some((x) => x.date === "2027-11-20"));
  assert.equal(h.length, 10);
});

test("WhatsApp Cloud API: monta o pedido do modelo e trata erro", async () => {
  assert.equal(createWhatsAppSender({ token: "", phoneNumberId: "" }), null);
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return calls.length === 1 ? { ok: true, json: async () => ({}) } : { ok: false, status: 400, json: async () => ({ error: { message: "Template não aprovado" } }) };
  };
  const s = createWhatsAppSender({ token: "tk", phoneNumberId: "123", template: "lembrete_agendamento", language: "pt_BR", apiVersion: "v21.0" }, fakeFetch);
  const f = { name: "Rita", service: "Manicure", date: "terça-feira, 8 de janeiro", time: "10:00", business: "Studio Dani" };
  await s.send("5511944445555", f);
  assert.equal(calls[0].url, "https://graph.facebook.com/v21.0/123/messages");
  assert.equal(calls[0].opts.headers.authorization, "Bearer tk");
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.to, "5511944445555");
  assert.equal(body.template.name, "lembrete_agendamento");
  assert.deepEqual(body.template.components[0].parameters.map((p) => p.text), ["Rita", "Manicure", "terça-feira, 8 de janeiro", "10:00", "Studio Dani"]);
  await assert.rejects(s.send("5511944445555", f), /Template não aprovado/);
});
