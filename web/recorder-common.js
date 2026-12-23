// Login and dialogs shared by the two chief recorder pages: scoring and setup.
// Logging in on one counts for the other in the same browser tab.
import { $, esc, api } from "/common.js";

export const session = {
  get token() { return sessionStorage.getItem("rec.token"); },
  get name() { return sessionStorage.getItem("rec.name"); },
  clear() { sessionStorage.removeItem("rec.token"); },
};

export function showLogin(app, onDone, msg = "") {
  app.innerHTML = `
  <form class="login card" id="f">
    <h1>Chief recorder</h1>
    <label for="name">Your name (goes on the audit trail)</label><input id="name" value="${esc(session.name ?? "")}" autocomplete="name">
    <label for="pin">Recorder PIN</label><input id="pin" type="password" autocomplete="off">
    <button class="primary">Log in</button>
    <div class="error">${esc(msg)}</div>
  </form>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/login", { method: "POST", body: { role: "recorder", name: $("#name").value, pin: $("#pin").value } });
      sessionStorage.setItem("rec.token", r.token); sessionStorage.setItem("rec.name", r.name);
      onDone();
    } catch (err) { showLogin(app, onDone, err.message); }
  };
}

/** A form with Cancel and Save. onSave may throw: its message is shown and the dialog stays open. */
export function openDialog(html, onSave, after = () => {}, saveLabel = "Save") {
  const d = document.createElement("dialog");
  d.innerHTML = `<form method="dialog">${html}<div class="error" id="derr"></div><div class="row"><button value="cancel" formnovalidate>Cancel</button><button class="primary" value="ok">${esc(saveLabel)}</button></div></form>`;
  document.body.append(d);
  d.querySelector("form").onsubmit = async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    try { await onSave(d); d.close(); await after(); } catch (err) { d.querySelector("#derr").textContent = err.message; }
  };
  d.onclose = () => d.remove();
  d.showModal();
  d.querySelector("input,textarea,select")?.focus();
  return d;
}
