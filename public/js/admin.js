import { $, api, esc, toast } from "./common.js";

const LABEL = { trial: "Teste", active: "Ativa", past_due: "Em atraso", canceled: "Cancelada", comp: "Cortesia" };
let data = null;
const fmt = (iso) => (iso ? new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").toLocaleDateString("pt-BR") : "—");

async function load() {
  try {
    data = await api("GET", "/admin/businesses");
  } catch (e) {
    $("status").textContent = e.status === 401 ? "Faça login primeiro." : e.status === 404 ? "Acesso restrito à administração." : e.message;
    if (e.status === 404) {
      api("GET", "/auth/me").then((me) => {
        $("status").textContent = `Acesso restrito à administração. Você entrou como ${me.user.email}: esse e-mail precisa estar na variável ADMIN_EMAILS.`;
      }).catch(() => {});
    }
    if (e.status === 401) location.replace("/entrar");
    return;
  }
  $("status").textContent = "";
  $("main").hidden = false;
  render();
}

function render() {
  const s = data.summary;
  $("stats").innerHTML = [
    [s.total, "contas"], [s.active, "pagando"], [s.trial, "em teste"], [s.pastDue, "em atraso"], [s.comp, "cortesia"], [s.blocked, "pausadas"],
  ].map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join("");
  const q = $("q").value.trim().toLowerCase();
  const st = $("fStatus").value;
  const rows = data.businesses.filter((b) =>
    (!q || [b.name, b.slug, b.ownerEmail, b.ownerName].some((v) => String(v).toLowerCase().includes(q))) &&
    (!st || (st === "blocked" ? !b.active : b.status === st)));
  $("rows").innerHTML = rows.map((b) => {
    let detail = "";
    if (b.status === "trial") detail = b.active ? `termina ${fmt(b.trialEndsAt)}` : `terminou ${fmt(b.trialEndsAt)}`;
    else if (b.paidUntil) detail = `pago até ${fmt(b.paidUntil)}`;
    return `<tr data-id="${b.id}" data-user="${b.userId}">
      <td><b>${esc(b.name)}</b><br><a href="/b/${esc(b.slug)}" target="_blank" rel="noopener" class="small">/b/${esc(b.slug)}</a></td>
      <td>${esc(b.ownerName)}<br><span class="small mut">${esc(b.ownerEmail)}</span></td>
      <td><span class="badge ${b.active ? "ok" : ""}">${LABEL[b.status] || esc(b.status)}${b.active ? "" : " · pausada"}</span><br><span class="small mut">${esc(detail)}${b.subscribed ? " · assinatura no Asaas" : ""}</span></td>
      <td>${b.bookings30d}</td>
      <td>${fmt(b.createdAt)}</td>
      <td><div class="acts"><button class="btn2" data-act="extend">+7 dias de teste</button>
        <button class="btn2" data-act="comp">${b.status === "comp" ? "Tirar cortesia" : "Dar cortesia"}</button>
        <button class="btn2" data-act="reset">Link de senha</button></div></td></tr>`;
  }).join("") || '<tr><td colspan="6" class="mut">Nenhuma conta encontrada.</td></tr>';
}

$("rows").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const tr = btn.closest("tr");
  const id = Number(tr.dataset.id);
  const b = data.businesses.find((x) => x.id === id);
  btn.disabled = true;
  try {
    if (btn.dataset.act === "reset") {
      const r = await api("POST", `/admin/users/${tr.dataset.user}/reset-link`, {});
      $("linkBox").hidden = false;
      $("linkOut").value = r.link;
      $("linkOut").select();
      toast("Link gerado. Copie e envie para a pessoa.");
    } else {
      const body = btn.dataset.act === "extend" ? { action: "extend_trial", days: 7 } : { action: "comp", value: b.status !== "comp" };
      const updated = await api("POST", `/admin/businesses/${id}`, body);
      Object.assign(b, updated);
      const r = await api("GET", "/admin/businesses");
      data = r;
      render();
      toast("Atualizado.");
    }
  } catch (err) {
    toast(err.message);
  }
  btn.disabled = false;
});
$("q").addEventListener("input", render);
$("fStatus").addEventListener("change", render);
load();
