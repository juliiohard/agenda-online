import { z } from "zod";
import { isValidDate, isValidTimezone } from "./time.js";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido (use HH:MM).");
const text = (max) => z.string().trim().max(max);
export const date = z.string().refine(isValidDate, "Data inválida (use AAAA-MM-DD).");
const phone = text(20).refine((v) => v === "" || v.replace(/\D/g, "").length >= 10, "Informe o telefone com DDD.");

export const signupSchema = z.object({
  name: text(60).min(2, "Informe seu nome."),
  email: z.string().trim().toLowerCase().email("E-mail inválido.").max(120),
  password: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200),
  businessName: text(60).min(2, "Informe o nome do negócio."),
  acceptTerms: z.literal(true, { message: "Para criar a conta, aceite os Termos de Uso e a Política de Privacidade." }),
});

export const password = z.string().min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200);
export const forgotSchema = z.object({ email: z.string().trim().toLowerCase().max(120) });
export const resetSchema = z.object({ token: z.string().min(10).max(200), password });
export const changePasswordSchema = z.object({ current: z.string().max(200), password });
export const documentSchema = z.object({
  document: z.string().transform((v) => v.replace(/\D/g, "")).refine((v) => v.length === 11 || v.length === 14, "Informe um CPF ou CNPJ válido."),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(120),
  password: z.string().max(200),
});

export const businessSchema = z.object({
  name: text(60).min(2, "Informe o nome do negócio."),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, "Endereço: 3 a 40 letras minúsculas, números ou hífens."),
  tagline: text(120).default(""),
  phone: text(20).default(""),
  timezone: z.string().refine(isValidTimezone, "Fuso horário inválido."),
  step: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
  lunch: z.tuple([hhmm, hhmm]).nullable().refine((l) => !l || l[0] < l[1], "A pausa precisa terminar depois de começar."),
  hours: z.record(z.enum(["0", "1", "2", "3", "4", "5", "6"]), z.tuple([hhmm, hhmm]).nullable())
    .refine((h) => Object.values(h).every((v) => !v || v[0] < v[1]), "O horário de fechar precisa ser depois do de abrir."),
  bookingDays: z.number().int().min(1).max(90),
  depositPercent: z.number().int().min(0, "Sinal: de 0 a 100%.").max(100, "Sinal: de 0 a 100%.").default(0),
  depositHoldMinutes: z.number().int().min(10, "Prazo do sinal: mínimo 10 minutos.").max(2880, "Prazo do sinal: máximo 48 horas.").default(120),
  pixKeyType: z.enum(["", "cpf", "cnpj", "telefone", "email", "aleatoria"]).default(""),
  pixKey: text(100).default(""),
  pixName: text(25).default(""),
  pixCity: text(15).default(""),
  policy: text(500).default(""),
  cancelNoticeHours: z.number().int().min(0).max(168, "Antecedência máxima: 168 horas (7 dias).").default(24),
  reminderEnabled: z.boolean().default(true),
  reminderTime: hhmm.default("18:00"),
});

export const blockSchema = z.object({
  from: date,
  to: date,
  reason: text(60).default(""),
}).refine((b) => b.from <= b.to, { message: "A data final precisa ser igual ou depois da inicial.", path: ["to"] });

export const serviceSchema = z.object({
  name: text(60).min(1, "Informe o nome do serviço."),
  duration: z.number().int().min(5).max(600),
  price: z.number().min(0).max(100000),
  active: z.boolean().default(true),
});

export const publicBookingSchema = z.object({
  serviceId: z.number().int().positive(),
  date,
  time: hhmm,
  name: text(60).min(2, "Informe seu nome."),
  phone: phone.refine((v) => v !== "", "Informe seu WhatsApp com DDD."),
  email: z.union([z.literal(""), z.string().trim().email("E-mail inválido.").max(120)]).default(""),
  note: text(280).default(""),
});

export const ownerBookingSchema = publicBookingSchema.extend({
  phone: phone.default(""),
});

/** Valida e devolve os dados, ou responde 400 com a primeira mensagem de erro. */
export function parse(schema, data, res) {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  res.status(400).json({ error: issue?.message || "Dados inválidos.", field: issue?.path?.join(".") });
  return null;
}
