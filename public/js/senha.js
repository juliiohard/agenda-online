import { $, api } from "./common.js";

const forgot = $("fForgot");
if (forgot) {
  forgot.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = forgot.querySelector("button");
    $("fgErr").textContent = "";
    btn.disabled = true;
    try {
      await api("POST", "/auth/forgot", { email: $("fgEmail").value });
      forgot.hidden = true;
      $("fgDone").hidden = false;
    } catch (err) {
      $("fgErr").textContent = err.message;
      btn.disabled = false;
    }
  });
}

const reset = $("fReset");
if (reset) {
  // O código vem depois do # para não ir parar em logs de servidor.
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  if (!token) {
    $("rsErr").textContent = "Link incompleto. Peça um link novo.";
    reset.querySelector("button").disabled = true;
  }
  reset.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = reset.querySelector("button");
    $("rsErr").textContent = "";
    if ($("rsPass").value !== $("rsPass2").value) { $("rsErr").textContent = "As duas senhas não são iguais."; return; }
    btn.disabled = true;
    try {
      await api("POST", "/auth/reset", { token, password: $("rsPass").value });
      location.replace("/painel");
    } catch (err) {
      $("rsErr").textContent = err.message;
      btn.disabled = false;
    }
  });
}
