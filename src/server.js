import { createApp } from "./app.js";
import { purgeExpiredSessions } from "./auth.js";
import { config } from "./config.js";
import { openDatabase } from "./db.js";

const db = openDatabase(config.databaseFile);
purgeExpiredSessions(db);
setInterval(() => purgeExpiredSessions(db), 6 * 60 * 60 * 1000).unref();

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
