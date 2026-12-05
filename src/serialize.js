import { toHHMM } from "./time.js";

export function businessOut(b) {
  const hoursMin = JSON.parse(b.hours_json);
  const hours = {};
  for (const d of ["0", "1", "2", "3", "4", "5", "6"]) {
    const h = hoursMin[d];
    hours[d] = Array.isArray(h) ? [toHHMM(h[0]), toHHMM(h[1])] : null;
  }
  return {
    slug: b.slug,
    name: b.name,
    tagline: b.tagline,
    phone: b.phone,
    timezone: b.timezone,
    step: b.step,
    lunch: b.lunch_start != null && b.lunch_end != null ? [toHHMM(b.lunch_start), toHHMM(b.lunch_end)] : null,
    hours,
    bookingDays: b.booking_days,
  };
}

export function serviceOut(s) {
  return { id: s.id, name: s.name, duration: s.duration, price: s.price_cents / 100, active: !!s.active };
}

export function bookingOut(b) {
  return {
    id: b.id,
    serviceId: b.service_id,
    serviceName: b.service_name,
    price: b.price_cents / 100,
    date: b.date,
    time: toHHMM(b.start_min),
    endTime: toHHMM(b.end_min),
    duration: b.end_min - b.start_min,
    clientName: b.client_name,
    clientPhone: b.client_phone,
    clientEmail: b.client_email,
    note: b.note,
    status: b.status,
    createdBy: b.created_by,
    createdAt: b.created_at,
  };
}
