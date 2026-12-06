import { $, api } from "./common.js";

// Já logado? Vai direto para o painel.
api("GET", "/auth/me").then(() => location.replace("/painel")).catch(() => {});

function showTab(which) {
  const signup = which === "signup";
  $("tabSignup").setAttribute("aria-selected", String(signup));
  $("tabLogin").setAttribute("aria-selected", String(!signup));
  $("fSignup").hidden = !signup;
  $("fLogin").hidden = signup;
  
}
$("tabSignup").addEventListener("click", () => { showTab("signup"); history.replaceState(null, "", "/cadastro"); });
$("tabLogin").addEventListener("click", () => { showTab("login"); history.replaceState(null, "", "/entrar"); });
if (location.pathname === "/entrar" || location.hash === "#entrar") showTab("login");

async function submit(form, errEl, call) {
  const btn = form.querySelector("button[type=submit]");
  errEl.textContent = "";
  btn.disabled = true;
  try {
    await call();
    location.href = "/painel";
  } catch (e) {
    errEl.textContent = e.message;
    btn.disabled = false;
  }
}

$("fSignup").addEventListener("submit", (e) => {
  e.preventDefault();
  submit(e.target, $("suErr"), () =>
    api("POST", "/auth/signup", {
      businessName: $("suBiz").value, name: $("suName").value, email: $("suEmail").value, password: $("suPass").value, acceptTerms: $("suTerms").checked,
    }));
});

$("fLogin").addEventListener("submit", (e) => {
  e.preventDefault();
  submit(e.target, $("liErr"), () => api("POST", "/auth/login", { email: $("liEmail").value, password: $("liPass").value }));
});
