import { createApp } from "./app.js";
import { purgeExpiredSessions } from "./auth.js";
import { backfillTrials, createAsaas } from "./billing.js";
import { config } from "./config.js";
import { openDatabase } from "./db.js";
import { createMailer } from "./mailer.js";
import { createWhatsAppSender, startReminderLoop } from "./reminders.js";

const db = openDatabase(config.databaseFile);
backfillTrials(db);
purgeExpiredSessions(db);
setInterval(() => purgeExpiredSessions(db), 6 * 60 * 60 * 1000).unref();
startReminderLoop(db, createWhatsAppSender());

const asaas = createAsaas();
const mailer = createMailer();
if (!asaas) console.log("Asaas não configurado (ASAAS_API_KEY): assinaturas desativadas.");
console.log(`Administração: primeira conta criada${config.adminEmails.length ? ` + ${config.adminEmails.length} e-mail(s) em ADMIN_EMAILS` : " (ADMIN_EMAILS vazia)"}.`);
if (!mailer) console.log("SMTP não configurado: links de nova senha aparecem só no log.");

const server = createApp(db, { asaas, mailer }).listen(config.port, () => {
  console.log(`${config.brand.name} rodando em http://localhost:${config.port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
