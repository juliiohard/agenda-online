// Assinatura do plano, troca de senha e atalho para a administração.
import { $, api, armed, brl, esc, toast } from "./common.js";

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "");
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
let billing = null;

function render() {
  const b = billing;
  const bar = $("planBar");
  const price = `${brl(b.plan.price)}/mês`;
  let msg = "";
  let tone = "";
  if (b.status === "trial") {
    if (b.active) {
      msg = b.subscribed
        ? `Teste grátis: faltam ${plural(b.daysLeft, "dia", "dias")}. Sua assinatura já está feita e a primeira cobrança vem no fim do teste.`
        : `Teste grátis: faltam ${plural(b.daysLeft, "dia", "dias")}. Assine para não pausar sua página de agendamento.`;
      tone = b.daysLeft <= 3 && !b.subscribed ? "warn" : "";
    } else {
      msg = "Seu teste grátis terminou e a página de agendamento está pausada. Assine para reabrir na hora.";
      tone = "bad";
    }
  } else if (b.status === "past_due") {
    msg = b.active
      ? `Mensalidade em aberto. Pague em até ${plural(b.daysLeft, "dia", "dias")} para a página não ser pausada.`
      : "Mensalidade em aberto e página de agendamento pausada. Pague a fatura para reabrir.";
    tone = "bad";
  } else if (b.status === "canceled") {
    msg = b.active ? `Assinatura cancelada. Sua página fica no ar até ${fmtDate(b.until)}.` : "Assinatura cancelada e página de agendamento pausada.";
    tone = b.active ? "warn" : "bad";
  } else if (b.status === "active" && !b.active) {
    msg = "Pagamento não identificado e página de agendamento pausada. Confira a fatura.";
    tone = "bad";
  }
  bar.hidden = !msg;
  bar.className = `planbar ${tone}`;
  bar.textContent = msg;

  $("subBox").hidden = false;
  const info = [];
  if (b.status === "comp") info.push("<p><b>Conta cortesia.</b> Sem cobrança.</p>");
  else {
    info.push(`<p><b>${esc(b.plan.name)}</b> · ${esc(price)}</p>`);
    if (b.status === "active") info.push(`<p class="small">Ativa. Pago até ${esc(fmtDate(b.paidUntil))}.</p>`);
    if (b.document) info.push(`<p class="small mut">Cobrança no documento ${esc(b.document)}</p>`);
    if (!b.configured) info.push(`<p class="small mut">A cobrança on-line ainda não foi ativada. Fale com o suporte para assinar.</p>`);
  }
  $("subInfo").innerHTML = info.join("");
  $("fSub").hidden = b.status === "comp" || b.subscribed || !b.configured;
  $("subBtn").textContent = b.status === "trial" && b.active ? "Assinar (paga só no fim do teste)" : `Assinar por ${price}`;
  const acts = [];
  if (b.invoiceUrl) acts.push(`<a class="btn2" href="${esc(b.invoiceUrl)}" target="_blank" rel="noopener">Pagar fatura</a>`);
  if (b.subscribed && b.status !== "comp") acts.push('<button class="btn2" type="button" id="subCancel">Cancelar assinatura</button>');
  $("subActs").innerHTML = acts.join("");
  $("subCancel")?.addEventListener("click", cancel);
}

async function cancel(e) {
  if (!armed(e.currentTarget, "Confirmar cancelamento")) return;
  $("subErr").textContent = "";
  try {
    billing = await api("POST", "/billing/cancel", {});
    render();
    toast("Assinatura cancelada.");
  } catch (err) {
    $("subErr").textContent = err.message;
  }
}

$("fSub").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("subBtn");
  $("subErr").textContent = "";
  btn.disabled = true;
  // Abre a aba já no clique, para o navegador não bloquear a fatura.
  const tab = window.open("about:blank", "_blank");
  try {
    const r = await api("POST", "/billing/subscribe", { document: $("subDoc").value });
    billing = r;
    render();
    if (r.invoiceUrl && tab) tab.location.href = r.invoiceUrl;
    else tab?.close();
    toast(r.invoiceUrl ? "Assinatura criada. A fatura abriu em outra aba." : "Assinatura criada.");
  } catch (err) {
    tab?.close();
    $("subErr").textContent = err.message;
  }
  btn.disabled = false;
});

$("fPass").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("passErr").textContent = "";
  try {
    await api("POST", "/auth/password", { current: $("pCur").value, password: $("pNew").value });
    $("pCur").value = $("pNew").value = "";
    toast("Senha trocada.");
  } catch (err) {
    $("passErr").textContent = err.message;
  }
});

api("GET", "/auth/me").then((me) => {
  $("bAdmin").hidden = !me.isAdmin;
  billing = me.billing;
  if (billing) render();
}).catch(() => {});
