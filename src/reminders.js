import { config } from "./config.js";
import { addDays, nowIn, toHHMM } from "./time.js";

const MAX_ATTEMPTS = 3;

/** Número no formato internacional, só dígitos (55 + DDD + número). */
export function waNumber(phone) {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return null;
  if (d.length <= 11) d = "55" + d;
  return d;
}

const longDate = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
};

/** Os mesmos dados alimentam o modelo da Meta e a mensagem do envio manual. */
export function reminderFields(b, biz, baseUrl = config.publicUrl) {
  return {
    name: b.client_name.split(" ")[0],
    service: b.service_name,
    date: longDate(b.date),
    time: toHHMM(b.start_min),
    business: biz.name,
    link: baseUrl ? `${baseUrl}/reserva/${b.cancel_token}` : "",
  };
}

export function reminderText(f) {
  return `Olá, ${f.name}! Passando para lembrar do seu horário de ${f.service} amanhã, ${f.date}, às ${f.time}, no ${f.business}.`
    + (f.link ? ` Se precisar cancelar: ${f.link}` : "")
    + " Até amanhã!";
}

/**
 * Envio pela WhatsApp Cloud API. O modelo (template) precisa estar aprovado na Meta
 * com 5 variáveis no corpo: {{1}} nome, {{2}} serviço, {{3}} data, {{4}} hora, {{5}} negócio.
 * Devolve null quando não há credenciais: aí os lembretes ficam para envio manual.
 */
export function createWhatsAppSender(wa = config.whatsapp, fetchImpl = fetch) {
  if (!wa.token || !wa.phoneNumberId) return null;
  return {
    async send(to, f) {
      const res = await fetchImpl(`https://graph.facebook.com/${wa.apiVersion}/${wa.phoneNumberId}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${wa.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: wa.template,
            language: { code: wa.language },
            components: [{
              type: "body",
              parameters: [f.name, f.service, f.date, f.time, f.business].map((text) => ({ type: "text", text })),
            }],
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message || `WhatsApp respondeu ${res.status}`);
      }
    },
  };
}

/** Agendamentos confirmados de amanhã que ainda não receberam lembrete, para negócios já no horário de envio. */
export function dueReminders(db, at = new Date()) {
  const out = [];
  for (const biz of db.prepare("SELECT * FROM businesses WHERE reminder_enabled = 1").all()) {
    const now = nowIn(biz.timezone, at);
    if (now.minutes < biz.reminder_minute) continue;
    const rows = db.prepare(
      `SELECT * FROM bookings WHERE business_id = ? AND date = ? AND status = 'confirmed'
         AND reminder_sent_at IS NULL AND reminder_attempts < ? AND client_phone != '' ORDER BY start_min`,
    ).all(biz.id, addDays(now.date, 1), MAX_ATTEMPTS);
    for (const b of rows) out.push({ b, biz });
  }
  return out;
}

/** Roda uma rodada de envios. Chamado a cada minuto pelo servidor. */
export async function runReminders(db, sender, at = new Date()) {
  if (!sender) return { sent: 0, failed: 0 };
  let sent = 0, failed = 0;
  const ok = db.prepare("UPDATE bookings SET reminder_sent_at = datetime('now'), reminder_error = NULL, reminder_attempts = reminder_attempts + 1 WHERE id = ?");
  const bad = db.prepare("UPDATE bookings SET reminder_error = ?, reminder_attempts = reminder_attempts + 1 WHERE id = ?");
  for (const { b, biz } of dueReminders(db, at)) {
    const to = waNumber(b.client_phone);
    if (!to) { bad.run("Telefone inválido", b.id); failed++; continue; }
    try {
      await sender.send(to, reminderFields(b, biz));
      ok.run(b.id);
      sent++;
    } catch (e) {
      bad.run(String(e.message).slice(0, 200), b.id);
      failed++;
    }
  }
  return { sent, failed };
}

/** Agenda a rodada a cada minuto, sem sobrepor execuções. */
export function startReminderLoop(db, sender) {
  if (!sender) {
    console.log("Lembretes automáticos desligados (sem WHATSAPP_TOKEN): o painel mostra os lembretes para envio manual.");
    return;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runReminders(db, sender);
      if (r.sent || r.failed) console.log(`Lembretes: ${r.sent} enviados, ${r.failed} com erro.`);
    } catch (e) {
      console.error("Erro nos lembretes:", e);
    } finally {
      running = false;
    }
  };
  setInterval(tick, 60 * 1000).unref();
  tick();
}
