import { randomToken } from "./auth.js";
import { checkFits } from "./slots.js";
import { toMin } from "./time.js";

export class BookingError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

/**
 * Cria um agendamento de forma atômica: a verificação de conflito e a gravação
 * acontecem na mesma transação, então dois clientes não pegam o mesmo horário.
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
    const cancelToken = randomToken(24);
    const info = db
      .prepare(
        `INSERT INTO bookings (business_id, service_id, service_name, price_cents, date, start_min, end_min,
           client_name, client_phone, client_email, note, created_by, cancel_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        business.id, service.id, service.name, service.price_cents, input.date, start, start + service.duration,
        input.name, input.phone || "", input.email || "", input.note || "", createdBy, cancelToken,
      );
    return db.prepare("SELECT * FROM bookings WHERE id = ?").get(info.lastInsertRowid);
  });
  return tx.immediate();
}

export function cancelBooking(db, bookingId) {
  db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ? AND status = 'confirmed'").run(bookingId);
  return db.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId);
}
