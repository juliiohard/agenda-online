import { Router } from "express";
import { requireAuth } from "../auth.js";
import { AsaasError, billingOut, cancelSubscription, handleAsaasEvent, subscribe, validDocument, webhookTokenOk } from "../billing.js";
import { documentSchema, parse } from "../schemas.js";

const fresh = (db, id) => db.prepare("SELECT * FROM businesses WHERE id = ?").get(id);

/** Assinatura do dono do negócio. */
export function billingRoutes(db, { asaas }) {
  const r = Router();
  r.use(requireAuth);

  r.get("/", (req, res) => res.json(billingOut(req.business)));

  r.post("/subscribe", async (req, res) => {
    const d = parse(documentSchema, req.body, res);
    if (!d) return;
    if (!validDocument(d.document)) return res.status(400).json({ error: "CPF ou CNPJ inválido. Confira os números.", field: "document" });
    if (req.business.plan_status === "comp") return res.status(400).json({ error: "Sua conta é cortesia e não precisa de assinatura." });
    try {
      const { invoiceUrl } = await subscribe(db, asaas, req.business, req.user, d.document);
      res.json({ ...billingOut(fresh(db, req.business.id)), invoiceUrl });
    } catch (e) {
      if (e instanceof AsaasError) return res.status(502).json({ error: `Não foi possível criar a assinatura: ${e.message}` });
      throw e;
    }
  });

  r.post("/cancel", async (req, res) => {
    try {
      await cancelSubscription(db, asaas, req.business);
    } catch (e) {
      if (e instanceof AsaasError) return res.status(502).json({ error: `Não foi possível cancelar no Asaas: ${e.message}` });
      throw e;
    }
    res.json(billingOut(fresh(db, req.business.id)));
  });

  return r;
}

/** Avisos automáticos do Asaas (pagamento recebido, vencido, assinatura cancelada...). */
export function asaasWebhook(db) {
  return (req, res) => {
    if (!webhookTokenOk(req.get("asaas-access-token"))) return res.status(401).json({ error: "Token inválido." });
    const result = handleAsaasEvent(db, req.body);
    res.json({ received: true, ...result });
  };
}
