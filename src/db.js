import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

// Cada item é uma migração. Nunca altere uma já publicada: acrescente outra no fim.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE businesses (
    id          INTEGER PRIMARY KEY,
    owner_id    INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    tagline     TEXT NOT NULL DEFAULT '',
    phone       TEXT NOT NULL DEFAULT '',
    timezone    TEXT NOT NULL,
    step        INTEGER NOT NULL DEFAULT 30,
    lunch_start INTEGER,
    lunch_end   INTEGER,
    hours_json  TEXT NOT NULL,
    booking_days INTEGER NOT NULL DEFAULT 21,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE services (
    id          INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    duration    INTEGER NOT NULL,
    price_cents INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    position    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX services_business ON services(business_id);

  CREATE TABLE bookings (
    id           INTEGER PRIMARY KEY,
    business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    service_id   INTEGER REFERENCES services(id) ON DELETE SET NULL,
    service_name TEXT NOT NULL,
    price_cents  INTEGER NOT NULL DEFAULT 0,
    date         TEXT NOT NULL,
    start_min    INTEGER NOT NULL,
    end_min      INTEGER NOT NULL,
    client_name  TEXT NOT NULL,
    client_phone TEXT NOT NULL DEFAULT '',
    client_email TEXT NOT NULL DEFAULT '',
    note         TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
    created_by   TEXT NOT NULL CHECK (created_by IN ('client','owner')),
    cancel_token TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    cancelled_at TEXT
  );
  CREATE INDEX bookings_business_date ON bookings(business_id, date);
  `,
  // 2: sinal via Pix. Agendamento pode ficar "pending" até o sinal ser recebido.
  `
  ALTER TABLE businesses ADD COLUMN deposit_percent INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE businesses ADD COLUMN deposit_hold_minutes INTEGER NOT NULL DEFAULT 120;
  ALTER TABLE businesses ADD COLUMN pix_key_type TEXT NOT NULL DEFAULT '';
  ALTER TABLE businesses ADD COLUMN pix_key TEXT NOT NULL DEFAULT '';
  ALTER TABLE businesses ADD COLUMN pix_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE businesses ADD COLUMN pix_city TEXT NOT NULL DEFAULT '';
  ALTER TABLE businesses ADD COLUMN policy TEXT NOT NULL DEFAULT '';

  CREATE TABLE bookings_new (
    id              INTEGER PRIMARY KEY,
    business_id     INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    service_id      INTEGER REFERENCES services(id) ON DELETE SET NULL,
    service_name    TEXT NOT NULL,
    price_cents     INTEGER NOT NULL DEFAULT 0,
    date            TEXT NOT NULL,
    start_min       INTEGER NOT NULL,
    end_min         INTEGER NOT NULL,
    client_name     TEXT NOT NULL,
    client_phone    TEXT NOT NULL DEFAULT '',
    client_email    TEXT NOT NULL DEFAULT '',
    note            TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','cancelled','expired')),
    created_by      TEXT NOT NULL CHECK (created_by IN ('client','owner')),
    cancel_token    TEXT NOT NULL UNIQUE,
    deposit_cents   INTEGER NOT NULL DEFAULT 0,
    deposit_paid_at TEXT,
    expires_at      INTEGER,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    cancelled_at    TEXT
  );
  INSERT INTO bookings_new (id, business_id, service_id, service_name, price_cents, date, start_min, end_min,
      client_name, client_phone, client_email, note, status, created_by, cancel_token, created_at, cancelled_at)
    SELECT id, business_id, service_id, service_name, price_cents, date, start_min, end_min,
      client_name, client_phone, client_email, note, status, created_by, cancel_token, created_at, cancelled_at FROM bookings;
  DROP TABLE bookings;
  ALTER TABLE bookings_new RENAME TO bookings;
  CREATE INDEX bookings_business_date ON bookings(business_id, date);
  CREATE INDEX bookings_pending ON bookings(status, expires_at);
  `,
  // 3: folgas/feriados, antecedência para cancelar e lembretes por WhatsApp.
  `
  ALTER TABLE businesses ADD COLUMN cancel_notice_hours INTEGER NOT NULL DEFAULT 24;
  ALTER TABLE businesses ADD COLUMN reminder_enabled INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE businesses ADD COLUMN reminder_minute INTEGER NOT NULL DEFAULT 1080;
  ALTER TABLE bookings ADD COLUMN reminder_sent_at TEXT;
  ALTER TABLE bookings ADD COLUMN reminder_attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE bookings ADD COLUMN reminder_error TEXT;

  CREATE TABLE blocks (
    id          INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    date_from   TEXT NOT NULL,
    date_to     TEXT NOT NULL,
    reason      TEXT NOT NULL DEFAULT '',
    CHECK (date_from <= date_to)
  );
  CREATE INDEX blocks_business ON blocks(business_id, date_from);
  `,
  // 4: assinatura (Asaas), recuperação de senha e aceite dos termos.
  `
  ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;

  ALTER TABLE businesses ADD COLUMN plan_status TEXT NOT NULL DEFAULT 'trial';
  ALTER TABLE businesses ADD COLUMN trial_ends_at INTEGER;
  ALTER TABLE businesses ADD COLUMN paid_until INTEGER;
  ALTER TABLE businesses ADD COLUMN asaas_customer_id TEXT;
  ALTER TABLE businesses ADD COLUMN asaas_subscription_id TEXT;
  ALTER TABLE businesses ADD COLUMN billing_document TEXT NOT NULL DEFAULT '';
  ALTER TABLE businesses ADD COLUMN invoice_url TEXT NOT NULL DEFAULT '';
  CREATE INDEX businesses_subscription ON businesses(asaas_subscription_id);
  CREATE INDEX businesses_customer ON businesses(asaas_customer_id);

  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE billing_events (
    id          INTEGER PRIMARY KEY,
    dedupe_key  TEXT NOT NULL UNIQUE,
    business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
    event       TEXT NOT NULL,
    payload     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
];

export function openDatabase(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.pragma("user_version", { simple: true });
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}
