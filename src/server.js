import { createApp } from "./app.js";
import { purgeExpiredSessions } from "./auth.js";
import { config } from "./config.js";
import { openDatabase } from "./db.js";
import { createWhatsAppSender, startReminderLoop } from "./reminders.js";

const db = openDatabase(config.databaseFile);
purgeExpiredSessions(db);
setInterval(() => purgeExpiredSessions(db), 6 * 60 * 60 * 1000).unref();
startReminderLoop(db, createWhatsAppSender());

const server = createApp(db).listen(config.port, () => {
  console.log(`Agenda online rodando em http://localhost:${config.port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
