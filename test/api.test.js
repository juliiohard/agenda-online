import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db.js";
import { slotsForDay } from "../src/slots.js";
import { addDays, nowIn, weekday } from "../src/time.js";

let server, base;

before(async () => {
  const db = openDatabase(":memory:");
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
    const r = await owner("POST", "/api/auth/signup", { name: "Ana", email: "ANA@exemplo.com", password: "senha-forte-1", businessName: "Salão da Ana" });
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
    assert.equal((await c("POST", "/api/auth/signup", { name: "X", email: "ana@exemplo.com", password: "outra-senha-1", businessName: "Outro" })).status, 400);
    assert.equal((await c("POST", "/api/auth/signup", { name: "Xu", email: "ana@exemplo.com", password: "outra-senha-1", businessName: "Outro" })).status, 409);
    assert.equal((await c("POST", "/api/auth/signup", { name: "Xu", email: "x@exemplo.com", password: "curta", businessName: "Outro" })).status, 400);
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
    await owner("POST", "/api/auth/signup", { name: "Bia", email: "bia@exemplo.com", password: "senha-forte-2", businessName: "Barbearia Bia" });
    slug = (await owner("GET", "/api/business")).data.slug;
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
    await other("POST", "/api/auth/signup", { name: "Cid", email: "cid@exemplo.com", password: "senha-forte-3", businessName: "Clínica Cid" });
    assert.equal((await other("POST", `/api/bookings/${mine.data.id}/cancel`, {})).status, 404);
    assert.equal((await other("GET", `/api/bookings?from=${monday}&to=${monday}`)).data.length, 0);
    assert.equal((await other("PUT", `/api/services/${service.id}`, { name: "x", duration: 30, price: 1, active: true })).status, 404);
  });

  test("dono altera configurações e o endereço público", async () => {
    const cur = (await owner("GET", "/api/business")).data;
    const r = await owner("PUT", "/api/business", { ...cur, slug: "bia-barbearia", hours: { ...cur.hours, 0: ["10:00", "14:00"] }, lunch: null });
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
