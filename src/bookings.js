import { randomToken } from "./auth.js";
import { pixCopyPaste } from "./pix.js";
import { checkFits } from "./slots.js";
import { toMin } from "./time.js";

export class BookingError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

/** O negócio cobra sinal quando tem porcentagem e chave Pix configuradas. */
export const depositEnabled = (biz) => biz.deposit_percent > 0 && !!biz.pix_key;
export const depositFor = (biz, priceCents) => (depositEnabled(biz) ? Math.round((priceCents * biz.deposit_percent) / 100) : 0);

/**
 * Cria um agendamento de forma atômica: a verificação de conflito e a gravação
 * acontecem na mesma transação, então dois clientes não pegam o mesmo horário.
 * Agendamentos de clientes com sinal ficam "pending" e seguram o horário até expires_at.
 */
export function createBooking(db, business, input, { createdBy }) {
  const tx = db.transaction(() => {
    const service = db
      .prepare("SELECT * FROM services WHERE id = ? AND business_id = ?")
      .get(input.serviceId, business.id);
    if (!service || (createdBy === "client" && !service.active)) throw new BookingError("Serviço não encontrado.", 404);
    const start = toMin(input.time);
    const problem = checkFits(db, business, input.date, start, service.duration, { allowPast: createdBy === "owner" });
    if (problem) throw new BookingError(problem);
    const deposit = createdBy === "client" ? depositFor(business, service.price_cents) : 0;
    const status = deposit > 0 ? "pending" : "confirmed";
    const expiresAt = deposit > 0 ? Math.floor(Date.now() / 1000) + business.deposit_hold_minutes * 60 : null;
    const info = db
      .prepare(
        `INSERT INTO bookings (business_id, service_id, service_name, price_cents, date, start_min, end_min,
           client_name, client_phone, client_email, note, created_by, cancel_token, status, deposit_cents, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        business.id, service.id, service.name, service.price_cents, input.date, start, start + service.duration,
        input.name, input.phone || "", input.email || "", input.note || "", createdBy, randomToken(24),
        status, deposit, expiresAt,
      );
    return db.prepare("SELECT * FROM bookings WHERE id = ?").get(info.lastInsertRowid);
  });
  return tx.immediate();
}

export function cancelBooking(db, bookingId) {
  db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ? AND status IN ('confirmed','pending')").run(bookingId);
  return db.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId);
}

/**
 * Dono confirma que recebeu o sinal. Também serve para reativar um agendamento
 * que expirou, desde que o horário continue livre.
 */
export function confirmDeposit(db, business, bookingId) {
  return db.transaction(() => {
    const b = db.prepare("SELECT * FROM bookings WHERE id = ? AND business_id = ?").get(bookingId, business.id);
    if (!b) throw new BookingError("Agendamento não encontrado.", 404);
    if (b.status === "expired") {
      const problem = checkFits(db, business, b.date, b.start_min, b.end_min - b.start_min, { ignoreId: b.id, allowPast: true });
      if (problem) throw new BookingError("O prazo do sinal venceu e esse horário já foi ocupado por outra pessoa.");
    } else if (b.status !== "pending") {
      throw new BookingError("Esse agendamento não está aguardando sinal.");
    }
    db.prepare("UPDATE bookings SET status = 'confirmed', deposit_paid_at = datetime('now'), expires_at = NULL WHERE id = ?").run(b.id);
    return db.prepare("SELECT * FROM bookings WHERE id = ?").get(b.id);
  }).immediate();
}

/** Dados de pagamento que o cliente vê enquanto o sinal está pendente. */
export function paymentInfo(biz, b) {
  if (!b.deposit_cents) return null;
  return {
    amount: b.deposit_cents / 100,
    percent: biz.deposit_percent,
    paid: !!b.deposit_paid_at,
    expiresAt: b.expires_at ? new Date(b.expires_at * 1000).toISOString() : null,
    pixKey: biz.pix_key,
    pixKeyType: biz.pix_key_type,
    pixName: biz.pix_name,
    pixCode: b.status === "pending"
      ? pixCopyPaste({ key: biz.pix_key, name: biz.pix_name, city: biz.pix_city, amountCents: b.deposit_cents, txid: `AG${b.id}` })
      : null,
  };
}
