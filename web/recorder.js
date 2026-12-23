// Chief recorder screen: watch marks arrive, check, correct (with a reason),
// penalties, scratches, publish versioned results.
import { $, esc, api, fmtTime, fmtClock } from "/common.js";
import { PANEL_NAMES } from "/routine-common.js";
import { bindRoutine, routineMain } from "/recorder-routine.js";

let token = sessionStorage.getItem("rec.token");
let me = sessionStorage.getItem("rec.name");
let data = null, rev = 0, active = sessionStorage.getItem("rec.event");
let showPins = false;
const app = $("#app");

function showLogin(msg = "") {
  app.innerHTML = `
  <form class="login card" id="f">
    <h1>Chief recorder</h1>
    <label>Your name (goes on the audit trail)</label><input id="name" value="${esc(me ?? "")}" autocomplete="name">
    <label>Recorder PIN</label><input id="pin" type="password" autocomplete="off">
    <button class="primary">Log in</button>
    <div class="error">${esc(msg)}</div>
  </form>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/login", { method: "POST", body: { role: "recorder", name: $("#name").value, pin: $("#pin").value } });
      token = r.token; me = r.name;
      sessionStorage.setItem("rec.token", token); sessionStorage.setItem("rec.name", me);
      poll(true);
    } catch (err) { showLogin(err.message); }
  };
}

async function poll(force = false) {
  if (!token) return;
  try {
    const r = await api(`/api/recorder/state${force ? "" : `?since=${rev}`}`, { token });
    if (r.unchanged) { data.tablets = r.tablets; renderTablets(); setConn(true); return; }
    data = r; rev = r.rev;
    if (!active || !data.events.some((e) => e.id === active)) active = data.events[0]?.id;
    render();
    setConn(true);
  } catch (e) {
    if (e.status === 401) { token = null; sessionStorage.removeItem("rec.token"); return showLogin("Please log in again."); }
    setConn(false);
  }
}
setInterval(() => { if (!$("dialog[open]")) poll(); }, 1500);

function setConn(ok) { const el = $("#conn"); if (el) el.innerHTML = ok ? `<span class="pill ok">Server OK</span>` : `<span class="pill bad">Server not responding</span>`; }

function render() {
  const ev = data.events.find((e) => e.id === active);
  const changed = data.events.filter((e) => e.id !== active && e.changedSincePublish);
  app.innerHTML = `
  <div class="topbar">
    <h1>${esc(data.competition.name)}</h1><span class="muted">Chief recorder: ${esc(me)}</span>
    <div class="spacer"></div><span id="conn"></span>
    <a href="/live" target="_blank">Live results</a>
    <button id="logout">Log out</button>
  </div>
  ${ev ? `<div class="eventbar">
    <button class="pick" id="pick">${esc(ev.title)} ▾</button>${badge(ev)}
    <div class="spacer"></div>
    ${changed.length ? `<span class="small">Changed, not republished:</span>${changed.map((e) => `<button data-ev="${esc(e.id)}" class="small">${esc(e.title)}</button>`).join("")}` : ""}
  </div>` : ""}
  ${ev ? eventView(ev) : `<div class="card" style="margin:14px">No events loaded.</div>`}`;
  setConn(true);
  renderTablets();
  const choose = (id) => { active = id; sessionStorage.setItem("rec.event", active); render(); };
  app.querySelectorAll("[data-ev]").forEach((b) => b.onclick = () => choose(b.dataset.ev));
  if ($("#pick")) $("#pick").onclick = () => eventList(choose);
  $("#logout").onclick = () => { token = null; sessionStorage.removeItem("rec.token"); showLogin(); };
  if (!ev) return;
  if (ev.kind === "routine") bindRoutine(app, ev, { dialog, token: () => token, render });
  else app.querySelectorAll("td.m").forEach((td) => td.onclick = () => markDialog(ev, td.dataset.entry, Number(td.dataset.f), Number(td.dataset.s)));
  app.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => entryDialog(ev, b.dataset.entry, b.dataset.act));
  app.querySelectorAll("[data-rmpen]").forEach((b) => b.onclick = () => removePenaltyDialog(ev, b.dataset.entry, b.dataset.rmpen));
  $("#publish").onclick = () => publishDialog(ev);
  $("#togglepins").onclick = () => { showPins = !showPins; render(); };
  app.querySelectorAll("[data-resetpin]").forEach((b) => b.onclick = () => dialog(`
    <h3>New PIN for ${esc(b.dataset.resetpin)}</h3>
    <p class="muted small">The old PIN stops working and any tablet this judge is logged in on is logged out. Marks already sent are kept.</p>
    <label>Reason</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
    async (d) => { await api("/api/recorder/reset-pin", { method: "POST", token, body: { judge: b.dataset.resetpin, reason: d.querySelector("#why").value } }); showPins = true; }));
}

function badge(e) {
  return e.missingMarks ? `<span class="pill bad">${e.missingMarks} missing</span>`
    : e.problems.length ? `<span class="pill bad">check</span>`
    : !e.versions.length ? `<span class="pill warn">ready</span>`
    : e.changedSincePublish ? `<span class="pill warn">changed since v${e.versions.at(-1).version}</span>`
    : `<span class="pill ok">v${e.versions.at(-1).version}</span>`;
}

/** Every event with its status. Screen updates pause while a dialog is open. */
function eventList(choose) {
  const d = document.createElement("dialog");
  d.className = "eventlist";
  const group = (name, evs) => (evs.length ? `<h4>${name}</h4>${evs.map((e) => `<button class="ev ${e.id === active ? "active" : ""}" data-choose="${esc(e.id)}"><span>${esc(e.title)}</span>${badge(e)}</button>`).join("")}` : "");
  d.innerHTML = `<div class="row" style="justify-content:space-between;margin:0"><h3>Choose an event</h3><button id="close">Close</button></div>
    ${group("Figures", data.events.filter((e) => e.kind !== "routine"))}${group("Routines", data.events.filter((e) => e.kind === "routine"))}`;
  document.body.append(d);
  d.onclose = () => d.remove();
  d.onclick = (e) => {
    const b = e.target.closest("[data-choose]");
    if (b) choose(b.dataset.choose);
    if (b || e.target === d || e.target.id === "close") d.close();
  };
  d.showModal();
}

/** Seats of an event as [label, judge name]. */
const seatsOf = (ev) => (ev.kind === "routine"
  ? Object.entries(PANEL_NAMES).flatMap(([p, name]) => ev.panels[p].map((j, i) => [`${name} ${i + 1}`, j]))
  : ev.judges.map((j, i) => [`J${i + 1}`, j])).filter(([, j]) => j);

function figuresMain(ev) {
  const nSeats = ev.entries.find((e) => e.figures.length)?.figures[0].marks.length ?? ev.judges.length;
  const head1 = ev.figures.map((f, i) => `<th colspan="${nSeats + 1}">${i + 1}. ${esc(f.name)} <span class="muted">DD ${esc(f.dd)}</span></th>`).join("");
  const head2 = ev.figures.map(() => Array.from({ length: nSeats }, (_, s) => `<th title="${esc(ev.judges[s] ?? "")}">J${s + 1}</th>`).join("") + `<th>Score</th>`).join("");
  const rows = ev.entries.map((e) => {
    const figs = e.status === "scratched"
      ? `<td colspan="${ev.figures.length * (nSeats + 1)}">Scratched</td>`
      : e.figures.map((f, fi) => f.marks.map((m, si) => {
          const cls = m === null ? "missing" : f.cancelled.includes(si) ? "cancel" : "";
          return `<td class="m ${cls}" data-entry="${esc(e.id)}" data-f="${fi}" data-s="${si + 1}" title="Click to correct">${m ?? "–"}</td>`;
        }).join("") + `<td class="score">${f.score ?? ""}</td>`).join("");
    const rank = e.status === "ranked" ? e.rank : e.status === "unranked" ? `<span title="${esc(e.rankedNote ?? "")}">NR</span>` : e.status === "scratched" ? "SCR" : "…";
    const pens = e.penalties.map((p) => `<div>-${esc(p.points)}${p.figure !== null && p.figure !== undefined ? ` (F${p.figure + 1})` : ""} <button data-rmpen="${esc(p.id)}" data-entry="${esc(e.id)}" title="Remove: ${esc(p.reason)}">×</button></div>`).join("");
    return `<tr class="${e.status}">
      <td class="rank">${rank}</td><td>${e.draw ?? "–"}</td>
      <td class="name"><div>${esc(e.name)}</div><div>${esc(e.club)}</div></td>
      ${figs}
      <td>${pens}</td>
      <td class="total">${e.total ?? (e.status === "incomplete" ? `<span class="pill bad">${e.missing} missing</span>` : "")}</td>
      <td><div class="actions">
        ${e.status !== "scratched" ? `<button data-act="penalty" data-entry="${esc(e.id)}">Penalty</button>` : ""}
        <button data-act="scratch" data-entry="${esc(e.id)}">${e.status === "scratched" ? "Reinstate" : "Scratch"}</button>
        ${e.status !== "scratched" ? `<button data-act="rank" data-entry="${esc(e.id)}">${e.status === "unranked" ? "Rank" : "Don't rank"}</button>` : ""}
      </div></td>
    </tr>`;
  }).join("");
  return `<div class="card grid-wrap">
      <table class="grid">
        <thead><tr><th rowspan="2">Rank</th><th rowspan="2">Draw</th><th rowspan="2">Swimmer</th>${head1}<th rowspan="2">Pen</th><th rowspan="2">Total</th><th rowspan="2"></th></tr><tr>${head2}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="small muted">Rules: ${esc(ev.ruleSet)}. Struck-through marks are the cancelled high and low. Red cells are marks not yet received. Click any mark to correct it or enter it for a judge. NR = scored but not ranked.</p>
    </div>`;
}

function eventView(ev) {
  const last = ev.versions.at(-1);
  const audit = data.audit.filter((a) => a.eventId === ev.id || !a.eventId);
  return `
  <div class="rec">
    ${ev.kind === "routine" ? routineMain(ev) : figuresMain(ev)}
    <div class="side">
      <div class="card">
        <h2>Publish</h2>
        ${ev.problems.length ? `<div class="problems">${ev.problems.map(esc).join("<br>")}</div>` : last && !ev.changedSincePublish ? `<div class="pill ok">Version ${last.version} is up to date</div>` : `<div class="pill warn">${last ? `Changed since version ${last.version}` : "All marks in, not yet published"}</div>`}
        <p><button class="primary" id="publish" ${ev.problems.length || (last && !ev.changedSincePublish) ? "disabled" : ""}>${last ? `Publish version ${last.version + 1}` : "Publish version 1"}</button></p>
        <div class="links">${ev.versions.slice().reverse().map((v) => `<a href="/results?event=${encodeURIComponent(ev.id)}&v=${v.version}" target="_blank">Version ${v.version} · ${fmtTime(v.publishedAt)} · ${esc(v.publishedBy)}</a>`).join("") || `<span class="muted small">Nothing published yet.</span>`}</div>
      </div>
      <div class="card"><h2>Tablets</h2><div class="tablets" id="tablets"></div></div>
      <div class="card"><h2>Judge PINs <button id="togglepins" class="small">${showPins ? "Hide" : "Show"}</button></h2>
        <div class="tablets">${seatsOf(ev).map(([label, name]) => `<div><span>${label} ${esc(name)}</span><span><strong>${showPins ? esc(data.judges.find((j) => j.name === name)?.pin) : "••••"}</strong> <button data-resetpin="${esc(name)}" class="small">New PIN</button></span></div>`).join("")}</div>
        <p class="small muted">Each judge has their own PIN for every event. Give it to them privately.</p></div>
      <div class="card"><h2>Audit trail</h2><div class="audit">${audit.map((a) => `<div><span class="muted">${fmtClock(a.at)} · ${esc(a.who)}</span><br>${esc(a.detail)}${a.reason ? `<br><em>Why: ${esc(a.reason)}</em>` : ""}</div>`).join("") || `<span class="muted">No changes yet.</span>`}</div></div>
    </div>
  </div>`;
}

function renderTablets() {
  const el = $("#tablets");
  if (!el || !data) return;
  const ev = data.events.find((e) => e.id === active);
  // Latest login per seat for this event.
  const bySeat = new Map();
  for (const t of data.tablets.filter((t) => t.eventId === active).sort((a, b) => a.lastSeen.localeCompare(b.lastSeen))) bySeat.set((t.panel ?? "") + t.seat, t);
  const order = (t) => "EASD".indexOf(t.panel ?? "E") * 100 + t.seat;
  el.innerHTML = [...bySeat.values()].sort((a, b) => order(a) - order(b)).map((t) =>
    `<div><span>${t.panel ? `${PANEL_NAMES[t.panel]} ${t.seat}` : `J${t.seat}`} ${esc(t.name)}</span><span class="pill ${t.online ? "ok" : "bad"}">${t.online ? "online" : `last seen ${fmtClock(t.lastSeen)}`}</span></div>`).join("")
    || `<span class="muted">No judges logged in for ${esc(ev?.title ?? "this event")}.</span>`;
}

// ---------- dialogs ----------

function dialog(html, onSave) {
  const d = document.createElement("dialog");
  d.innerHTML = `<form method="dialog">${html}<div class="error" id="derr"></div><div class="row"><button value="cancel" formnovalidate>Cancel</button><button class="primary" value="ok">Save</button></div></form>`;
  document.body.append(d);
  d.querySelector("form").onsubmit = async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    try { await onSave(d); d.close(); await poll(true); } catch (err) { d.querySelector("#derr").textContent = err.message; }
  };
  d.onclose = () => d.remove();
  d.showModal();
  d.querySelector("input,textarea,select")?.focus();
  return d;
}

const entryOf = (ev, id) => ev.entries.find((e) => e.id === id);

function markDialog(ev, entryId, f, s) {
  const e = entryOf(ev, entryId);
  const cur = e.figures[f]?.marks[s - 1];
  dialog(`
    <h3>${cur === null || cur === undefined ? "Enter" : "Correct"} mark</h3>
    <div class="muted">${esc(e.name)} · Figure ${f + 1} ${esc(ev.figures[f].name)} · J${s} ${esc(ev.judges[s - 1] ?? "")}</div>
    <label>Current mark</label><div><strong>${cur ?? "none received"}</strong></div>
    <label>New mark (blank = remove the mark)</label><input id="v" inputmode="decimal" value="${esc(cur ?? "")}">
    <label>Reason (required, printed on the next results version)</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
    (d) => api("/api/recorder/correct", { method: "POST", token, body: { eventId: ev.id, entryId, figure: f, seat: s, value: d.querySelector("#v").value.trim() || null, reason: d.querySelector("#why").value } }));
}

function entryDialog(ev, entryId, act) {
  const e = entryOf(ev, entryId);
  const rows = ev.kind === "routine" ? e.routine.elements.map((x) => x.code) : ev.figures.map((x) => x.name);
  const rowName = ev.kind === "routine" ? "element" : "figure";
  if (act === "penalty") {
    return dialog(`
      <h3>Penalty</h3><div class="muted">${esc(e.name)}</div>
      <label>Points deducted from the total</label><input id="p" inputmode="decimal" required>
      <label>Against ${rowName} (as printed)</label><select id="f"><option value="">None</option>${rows.map((x, i) => `<option value="${i}">${i + 1}. ${esc(x)}</option>`).join("")}</select>
      <label>Reason</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
      (d) => api("/api/recorder/penalty", { method: "POST", token, body: { eventId: ev.id, entryId, points: d.querySelector("#p").value, figure: d.querySelector("#f").value === "" ? null : Number(d.querySelector("#f").value), reason: d.querySelector("#why").value } }));
  }
  const scratch = act === "scratch";
  const to = scratch ? e.status !== "scratched" : e.status === "unranked";
  const label = scratch ? (to ? "Scratch" : "Reinstate") : (to ? "Rank" : "Don't rank");
  return dialog(`
    <h3>${label} ${esc(e.name)}</h3>
    <p class="muted small">${scratch ? (to ? "Scratched entries stay on the results sheet, marked as scratched. Any marks they have are kept but ignored, and come back if you reinstate them." : "The swimmer goes back into the event.") : to ? "The swimmer will take a place." : "The swimmer is still scored but takes no place and does not push anyone down. The reason is printed on the sheet."}</p>
    <label>Reason</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
    (d) => api("/api/recorder/entry-status", { method: "POST", token, body: { eventId: ev.id, entryId, ...(scratch ? { scratched: to } : { ranked: to }), reason: d.querySelector("#why").value } }));
}

function removePenaltyDialog(ev, entryId, penaltyId) {
  const e = entryOf(ev, entryId), p = e.penalties.find((x) => x.id === penaltyId);
  dialog(`<h3>Remove penalty</h3><div class="muted">${esc(e.name)}: -${esc(p.points)} (${esc(p.reason)})</div><label>Reason</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
    (d) => api("/api/recorder/penalty/remove", { method: "POST", token, body: { eventId: ev.id, entryId, penaltyId, reason: d.querySelector("#why").value } }));
}

function publishDialog(ev) {
  const next = (ev.versions.at(-1)?.version ?? 0) + 1;
  const d = dialog(`
    <h3>Publish ${esc(ev.title)}, version ${next}</h3>
    <p class="muted small">This freezes the results as version ${next}, with today's date and time and your name. ${next > 1 ? "Every correction since the last version is listed on the sheet with its reason." : ""} Earlier versions stay available.</p>
    <label>Note on the sheet (optional)</label><input id="note" placeholder="${next > 1 ? "e.g. Corrected J2 mark for figure 2" : ""}">`,
    async (dd) => {
      const r = await api("/api/recorder/publish", { method: "POST", token, body: { eventId: ev.id, note: dd.querySelector("#note").value } });
      window.open(`/results?event=${encodeURIComponent(ev.id)}&v=${r.version}`, "_blank");
    });
  d.querySelector("button.primary").textContent = "Publish";
}

if (token) poll(true); else showLogin();
