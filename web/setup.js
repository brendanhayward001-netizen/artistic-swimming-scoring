// Competition setup: events, judges, swimmers and coach cards. Each card on the screen
// saves on its own; the server checks it and writes it to the audit trail.
import { $, esc, api } from "/common.js";
import { makeGrid } from "/grid.js";
import { openDialog, session, showLogin } from "/recorder-common.js";
import { COMPONENTS, PANEL_NAMES } from "/routine-common.js";

const app = $("#app");
let state = null, active = sessionStorage.getItem("setup.event");
let dirty = new Set();   // cards with typing that has not been saved
let draft = null;        // the event being added

const ELEMENT_LABELS = { TRE: "TRE (required elements)", HYBRID: "HYBRID", ACRO: "ACRO", ChoHY: "ChoHY" };
const post = (path, body) => api(`/api/recorder/setup/${path}`, { method: "POST", token: session.token, body });
const eventNow = () => state.events.find((e) => e.id === active);
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const login = (msg) => { session.clear(); showLogin(app, start, msg); };

async function load() {
  try { state = await api("/api/recorder/setup", { token: session.token }); return true; }
  catch (e) { if (e.status === 401) login("Please log in."); else app.innerHTML = `<div class="login card"><p class="error">${esc(e.message)}</p><button class="primary" onclick="location.reload()">Try again</button></div>`; return false; }
}

async function start() {
  if (!session.token) return login();
  if (!await load()) return;
  dirty = new Set(); draft = null;
  if (!eventNow()) active = state.events[0]?.id ?? null;
  app.innerHTML = `
    <div class="topbar">
      <h1>Competition setup</h1><span class="muted" id="who"></span>
      <div class="spacer"></div>
      <a href="/recorder">Chief recorder screen</a>
      <button id="logout">Log out</button>
    </div>
    <div class="setup"><div class="side" id="left"></div><div class="stack" id="main"></div></div>`;
  $("#who").textContent = session.name;
  $("#logout").onclick = () => leave(() => login());
  renderLeft(); renderMain();
}

/** Do something that leaves the event, after asking about typing that is not saved. */
function leave(go) {
  if (!dirty.size) return go();
  openDialog(`<h3>Leave without saving?</h3><p>${esc([...dirty].join(" and "))} ${dirty.size === 1 ? "has" : "have"} changes that are not saved.</p>`, async () => { dirty.clear(); }, go, "Leave without saving");
}
window.addEventListener("beforeunload", (e) => { if (dirty.size) e.preventDefault(); });

// ---------- left: competition and event list ----------

function renderLeft() {
  const c = state.competition;
  $("#left").innerHTML = `
    <div class="card">
      <h2>${esc(c.name)}</h2><div class="muted small">${esc(c.venue) || "No venue entered"}</div>
      <div class="buttons"><button class="small" id="editcomp">Edit name</button><button class="small" id="newcomp">New competition</button></div>
    </div>
    <div class="card">
      <h2>Events</h2>
      ${state.events.map((e) => `<button class="ev ${e.id === active ? "active" : ""}" data-ev="${esc(e.id)}"><span>${esc(e.details.title)}</span>${pill(e)}</button>`).join("") || `<p class="muted small">No events yet.</p>`}
      <button class="primary wide" id="addevent">Add event</button>
    </div>
    ${state.judges.length ? `<div class="card">
      <h2>Judges</h2><p class="muted small">Each judge's PIN is on the chief recorder screen.</p>
      ${state.judges.map((j) => `<div class="judgerow"><span title="${esc(j.events.join(", "))}">${esc(j.name)} <span class="muted small">${s(j.events.length, "event")}</span></span><button class="small" data-rename="${esc(j.name)}">Fix name</button></div>`).join("")}
    </div>` : ""}`;
  $("#left").querySelectorAll("[data-ev]").forEach((b) => b.onclick = () => leave(() => choose(b.dataset.ev)));
  $("#left").querySelectorAll("[data-rename]").forEach((b) => b.onclick = () => renameDialog(b.dataset.rename));
  $("#addevent").onclick = () => leave(() => { active = null; draft = { kind: "figures", title: "", novice: false }; renderLeft(); renderMain(); $("#title").focus(); });
  $("#editcomp").onclick = () => competitionDialog(false);
  $("#newcomp").onclick = () => leave(() => competitionDialog(true));
}

const pill = (e) => (e.todo.length ? `<span class="pill warn">${e.todo.length} to do</span>` : e.changedSincePublish ? `<span class="pill warn">republish</span>` : e.published ? `<span class="pill ok">published</span>` : e.started ? `<span class="pill ok">judging</span>` : `<span class="pill ok">ready</span>`);
function choose(id) { active = id; draft = null; sessionStorage.setItem("setup.event", id); renderLeft(); renderMain(); }

function competitionDialog(fresh) {
  const c = state.competition;
  openDialog(`
    <h3>${fresh ? "Start a new competition" : "Competition name"}</h3>
    ${fresh ? `<p class="small">This starts an empty competition: no events, swimmers, judges or marks. <strong>${esc(c.name)}</strong> is moved to the archive folder on this laptop with all its marks, results and audit trail. Its results pages stop working and judges are logged out.</p>` : ""}
    <label for="cname">Name</label><input id="cname" value="${fresh ? "" : esc(c.name)}" required>
    <label for="cvenue">Venue</label><input id="cvenue" value="${fresh ? "" : esc(c.venue)}">
    ${fresh && state.events.length ? `<label for="confirm">To confirm, type the current name: ${esc(c.name)}</label><input id="confirm" autocomplete="off" required>` : ""}`,
    (d) => post(fresh ? "new-competition" : "competition", { name: $("#cname", d).value, venue: $("#cvenue", d).value, confirm: $("#confirm", d)?.value }),
    fresh ? start : async () => { if (await load()) renderLeft(); }, fresh ? "Start new competition" : "Save");
}

function renameDialog(name) {
  const mustSay = state.events.some((e) => e.started && Object.values(e.panel).flat().includes(name));
  openDialog(`
    <h3>Fix the name of ${esc(name)}</h3>
    <p class="muted small">Corrects the spelling in every event. The judge keeps their PIN and stays logged in. To put a different person in the seat, change the judges in the event instead.</p>
    <label for="to">Correct name</label><input id="to" value="${esc(name)}" required>
    ${mustSay ? `<label for="why">Reason</label><textarea id="why" rows="2" required minlength="3"></textarea>` : ""}`,
    (d) => post("rename-judge", { from: name, to: $("#to", d).value, reason: $("#why", d)?.value }), () => refresh());
}

// ---------- right: one event ----------

/** Reload after a save and redraw everything except cards with unsaved typing. */
async function refresh() {
  if (!await load()) return;
  renderLeft(); renderMain(true);
}

const CARDS = { details: "Event details", panel: "Judges", entries: "Entries", cards: "Coach cards" };

function renderMain(keepDirty = false) {
  const main = $("#main"), ev = eventNow();
  if (!ev && !draft) { main.innerHTML = `<div class="card"><h2>Start here</h2><p>Add an event, then fill in its judges and swimmers. For routines, add a coach card for each one. Judges can log in on their tablets as soon as they are in a seat.</p></div>`; return; }
  const ids = draft ? ["details"] : ev.kind === "routine" ? ["details", "panel", "entries", "cards"] : ["details", "panel", "entries"];
  if (!keepDirty || main.dataset.event !== (ev?.id ?? "new")) {
    main.dataset.event = ev?.id ?? "new";
    main.innerHTML = `<div id="status"></div>${ids.map((id) => `<div class="card" id="card-${id}"></div>`).join("")}`;
    dirty.clear();
  }
  $("#status").innerHTML = ev ? `<div class="card ready">
    ${ev.todo.length ? `<strong>Still to do:</strong> ${ev.todo.map(esc).join(" · ")}` : ev.changedSincePublish ? `<strong>Changed since version ${ev.published} was published.</strong> Publish it again on the chief recorder screen.` : `<strong class="good">${ev.published ? "Published." : ev.started ? "Judging has started." : "Ready to judge."}</strong>`}
    ${ev.notes.length ? `<div class="muted small">${ev.notes.map(esc).join(". ")}.</div>` : ""}
    ${ev.started ? `<div class="small">This event already has marks or results. Changes need a reason, which goes in the audit trail.</div>` : ""}</div>` : "";
  const draw = { details: detailsCard, panel: panelCard, entries: entriesCard, cards: coachCards };
  for (const id of ids) if (!dirty.has(CARDS[id])) draw[id]($(`#card-${id}`), ev);
}

/** Heading, body and save bar of one card. save() returns what to send. */
function card(el, ev, id, { tools = "", body, save, path, saveLabel = "Save", after }) {
  el.innerHTML = `<div class="cardhead"><h2>${CARDS[id]}</h2><div class="spacer"></div>${tools}</div>${body}
    <div class="savebar">${ev?.started ? `<input class="why" placeholder="Reason for the change" aria-label="Reason for the change">` : ""}
      <button class="primary" data-save disabled>${saveLabel}</button><span class="msg" role="status"></span></div>`;
  const button = $("[data-save]", el), msg = $(".msg", el);
  const changed = () => { dirty.add(CARDS[id]); button.disabled = false; msg.textContent = "Not saved yet"; msg.className = "msg muted"; };
  el.oninput = (e) => { if (!e.target.matches(".why, [data-nosave]")) changed(); };
  button.onclick = async () => {
    button.disabled = true;
    try {
      const r = await post(path, { id: ev?.id, ...save(), reason: $(".why", el)?.value });
      dirty.delete(CARDS[id]);
      if (after) after(r);
      await refresh();
      const now = $(`#card-${id} .msg`);
      if (now) { now.className = "msg good"; now.textContent = ["Saved.", ...(r.messages ?? [])].join(" "); }
    } catch (e) { msg.className = "msg error"; msg.textContent = e.message; button.disabled = false; }
  };
  return changed;
}

/** A "Copy from another event" menu, for the events that `pick` returns something for. */
function copyMenu(el, ev, pick, use) {
  const from = state.events.filter((e) => e.id !== ev?.id && pick(e));
  const menu = $("[data-copy]", el);
  if (!from.length) return menu.remove();
  menu.innerHTML = `<option value="">Copy from another event…</option>${from.map((e) => `<option value="${esc(e.id)}">${esc(e.details.title)}</option>`).join("")}`;
  menu.onchange = () => { const e = from.find((x) => x.id === menu.value); menu.value = ""; if (e) use(pick(e)); };
}
const COPY = `<select data-copy data-nosave class="small" aria-label="Copy from another event"></select>`;

function detailsCard(el, ev) {
  const kind = ev?.kind ?? draft.kind, d = ev?.details ?? draft;
  const { presets, figureRuleSets } = state.options;
  const factor = (group, key, label, value) => `<div><label for="f-${key}">${esc(label)}</label><input id="f-${key}" data-${group}="${key}" inputmode="decimal" value="${esc(value ?? "")}"></div>`;
  const stamp = ev?.stamps.details;
  let grid;
  const changed = card(el, ev, "details", {
    tools: ev ? (ev.started ? "" : `<button class="small danger" data-delete>Delete event</button>`) : `<button class="small" data-cancel>Cancel</button>`,
    saveLabel: ev ? "Save" : "Add event", path: "event",
    body: `
      ${ev ? "" : `<div class="choice" role="group" aria-label="Kind of event">${[["figures", "Figures"], ["routine", "Technical or free routine"]].map(([k, l]) => `<button data-kind="${k}" class="${k === kind ? "on" : ""}" aria-pressed="${k === kind}">${l}</button>`).join("")}</div>`}
      <div class="fields">
        <div class="grow"><label for="title">Event title, as printed on the results</label><input id="title" value="${esc(d.title)}" placeholder="${kind === "figures" ? "Youth Figures" : "Youth Women Solo Free"}"></div>
        ${kind === "figures" ? `<div><label for="ruleset">Number of judges</label><select id="ruleset">${figureRuleSets.map((r) => `<option value="${r.id}" ${r.id === d.ruleSet ? "selected" : ""}>${r.judges}</option>`).join("")}</select></div>` : ""}
      </div>
      <label class="check"><input type="checkbox" id="novice" ${d.novice ? "checked" : ""}> Novice event</label>
      ${kind === "figures" ? `<div class="cardhead"><h3>Figures</h3><div class="spacer"></div>${COPY}</div><div id="figs"></div>` : `
        ${ev ? "" : `<label for="preset">Type of routine (fills in the factors used at NAG 2026)</label><select id="preset"><option value="">Choose a type, or enter the factors yourself</option>${presets.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join("")}</select>`}
        <label class="check"><input type="checkbox" id="sync" ${d.sync ? "checked" : ""}> Has synchronisation judges (duets and teams)</label>
        <label for="acro">Acrobatics (sets the base mark for an ACRO element)</label><select id="acro">${[["", "None in this event"], ["pair", "Pair (duets)"], ["team", "Team"]].map(([v, l]) => `<option value="${v}" ${v === (d.acrobatics ?? "") ? "selected" : ""}>${l}</option>`).join("")}</select>
        <h3>Element factors</h3><p class="muted small">Leave a factor blank if that element isn't used in this event.</p>
        <div class="fields">${Object.entries(ELEMENT_LABELS).map(([k, l]) => factor("ef", k, l, d.elementFactors?.[k])).join("")}</div>
        <h3>Artistic Impression factors</h3>
        <div class="fields">${Object.entries(COMPONENTS).map(([k, l]) => factor("af", k, l, d.artisticFactors?.[k])).join("")}</div>`}`,
    save: () => ({
      kind, stamp, title: $("#title", el).value, novice: $("#novice", el).checked,
      ...(kind === "figures" ? { ruleSet: $("#ruleset", el).value, figures: grid.rows().map(({ name, dd }) => ({ name, dd })) } : {
        sync: $("#sync", el).checked, acrobatics: $("#acro", el).value,
        elementFactors: Object.fromEntries([...el.querySelectorAll("[data-ef]")].map((i) => [i.dataset.ef, i.value])),
        artisticFactors: Object.fromEntries([...el.querySelectorAll("[data-af]")].map((i) => [i.dataset.af, i.value])),
      }),
    }),
    after: (r) => { if (!ev) { active = r.id; draft = null; sessionStorage.setItem("setup.event", active); } },
  });
  if (kind === "figures") {
    grid = makeGrid($("#figs", el), { cols: [{ key: "name", label: "Figure" }, { key: "dd", label: "DD", width: "90px" }], rows: d.figures ?? [], minRows: 4, addLabel: "Add figure", onChange: changed });
    copyMenu(el, ev, (e) => (e.kind === "figures" ? e.details.figures : null), (f) => grid.replace(f));
  }
  el.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => { draft = { ...draft, kind: b.dataset.kind, title: $("#title", el).value, novice: $("#novice", el).checked }; dirty.clear(); detailsCard(el, null); });
  if ($("#preset", el)) $("#preset", el).onchange = (e) => {
    const p = presets.find((x) => x.id === e.target.value);
    if (!p) return;
    $("#sync", el).checked = p.sync;
    $("#acro", el).value = p.acrobatics ?? "";
    el.querySelectorAll("[data-ef]").forEach((i) => { i.value = p.elementFactors[i.dataset.ef] ?? ""; });
    el.querySelectorAll("[data-af]").forEach((i) => { i.value = p.artisticFactors[i.dataset.af]; });
  };
  if ($("[data-cancel]", el)) $("[data-cancel]", el).onclick = () => leave(() => { draft = null; active = state.events[0]?.id ?? null; renderLeft(); renderMain(); });
  if ($("[data-delete]", el)) $("[data-delete]", el).onclick = () => openDialog(`<h3>Delete ${esc(d.title)}?</h3><p>Its judges, ${s(ev.entries.length, "entry", "entries")}${kind === "routine" ? " and coach cards" : ""} are removed. This can't be undone.</p>`,
    () => post("event/delete", { id: ev.id }), () => { dirty.clear(); return start(); }, "Delete event");
}

function panelCard(el, ev) {
  const routine = ev.kind === "routine", stamp = ev.stamps.panel;
  const seats = (p, names) => names.map((n, i) => `<label class="seat"><span>${p === "D" ? i + 1 : `J${i + 1}`}</span><input data-panel="${p}" value="${esc(n)}" list="judgenames" autocomplete="off" aria-label="${routine ? `${PANEL_NAMES[p]} ` : ""}${p === "D" ? "controller " : "J"}${i + 1}"></label>`).join("");
  const read = (p) => [...el.querySelectorAll(`[data-panel="${p}"]`)].map((i) => i.value);
  const changed = card(el, ev, "panel", {
    tools: COPY, path: "panel",
    body: `<datalist id="judgenames">${state.judges.map((j) => `<option value="${esc(j.name)}">`).join("")}</datalist>
      ${routine ? `<div class="panels">${Object.entries(ev.panel).filter(([, names]) => names.length).map(([p, names]) => `<div><h3>${PANEL_NAMES[p]}</h3>${seats(p, names)}</div>`).join("")}</div>
        <p class="muted small">An empty Elements or Artistic Impression seat uses the average of the other judges. Each difficulty controller sends their own card, and a base mark needs at least 2 of them. The third seat can be empty.</p>`
      : `<div class="panels">${`<div>${seats("F", ev.panel)}</div>`}</div><p class="muted small">This panel judges every figure in the event.</p>`}`,
    save: () => ({ stamp, panel: routine ? Object.fromEntries(Object.keys(PANEL_NAMES).map((p) => [p, read(p)])) : read("F") }),
  });
  copyMenu(el, ev, (e) => (e.kind === ev.kind && Object.values(e.panel).flat().some(Boolean) ? e.panel : null), (panel) => {
    for (const p of routine ? Object.keys(PANEL_NAMES) : ["F"]) el.querySelectorAll(`[data-panel="${p}"]`).forEach((i, k) => { i.value = (routine ? panel[p] : panel)[k] ?? ""; });
    changed();
  });
}

function entriesCard(el, ev) {
  const stamp = ev.stamps.entries, routine = ev.kind === "routine";
  let grid;
  const flagged = ev.entries.filter((e) => e.scratched || !e.ranked);
  const changed = card(el, ev, "entries", {
    tools: `${ev.started ? "" : `<button class="small" data-lots>Draw lots</button>`}${COPY}`, path: "entries",
    body: `<p class="muted small">Type them in, or copy the rows from Excel (name, club, draw) and paste into the first empty box.${routine ? " For a duet or team, the name is what goes on the results." : ""}</p><div id="rows"></div>
      ${flagged.length ? `<p class="small">${flagged.map((e) => `${esc(e.name)}: ${e.scratched ? "scratched" : `not ranked${e.rankedNote ? ` (${esc(e.rankedNote)})` : ""}`}`).join("<br>")}</p>` : ""}
      ${ev.started ? `<p class="muted small">To withdraw someone now, scratch them on the chief recorder screen so they stay on the results sheet.</p>` : ""}`,
    save: () => ({ stamp, entries: grid.rows() }),
  });
  grid = makeGrid($("#rows", el), {
    cols: [{ key: "name", label: "Name" }, { key: "club", label: "Club" }, { key: "draw", label: "Draw", width: "80px" }],
    rows: [...ev.entries].sort((a, b) => (a.draw ?? 999) - (b.draw ?? 999)), minRows: 3, addLabel: routine ? "Add routine" : "Add swimmer", onChange: changed,
  });
  copyMenu(el, ev, (e) => (e.entries.length ? e.entries : null), (list) => grid.replace([...grid.rows(), ...list.map(({ name, club }) => ({ name, club }))]));
  if ($("[data-lots]", el)) $("[data-lots]", el).onclick = () => {
    const rows = grid.rows();
    for (let i = rows.length - 1; i > 0; i--) { const j = randomBelow(i + 1); [rows[i], rows[j]] = [rows[j], rows[i]]; }
    if (rows.length) grid.replace(rows.map((r, i) => ({ ...r, draw: i + 1 })));
  };
}

/** Every number equally likely, so the draw is fair. */
function randomBelow(n) {
  const limit = Math.floor(2 ** 32 / n) * n, x = new Uint32Array(1);
  do crypto.getRandomValues(x); while (x[0] >= limit);
  return x[0] % n;
}

function coachCards(el, ev) {
  const list = [...ev.entries].sort((a, b) => (a.draw ?? 999) - (b.draw ?? 999));
  const total = (els) => els.reduce((n, e) => n + Number(e.dd), 0).toFixed(3);
  el.innerHTML = `<div class="cardhead"><h2>${CARDS.cards}</h2></div>
    ${list.length ? `<table class="coach"><tbody>${list.map((e) => `<tr><td class="no">${e.draw ?? "–"}</td><td><strong>${esc(e.name)}</strong><div class="muted small">${e.elements.map((x) => `${esc(x.code)} ${esc(x.dd)}`).join(" · ")}</div></td>
      <td class="right">${e.scratched ? `<span class="pill grey">scratched</span>` : e.elements.length ? `${s(e.elements.length, "element")}<div class="muted small">DD ${total(e.elements)}</div>` : `<span class="pill warn">missing</span>`}</td>
      <td class="right"><button class="small" data-card="${esc(e.id)}">${e.elements.length ? "Edit" : "Enter card"}</button></td></tr>`).join("")}</tbody></table>`
    : `<p class="muted small">Save the entries first, then enter a coach card for each routine.</p>`}`;
  el.querySelectorAll("[data-card]").forEach((b) => b.onclick = () => coachDialog(ev, ev.entries.find((e) => e.id === b.dataset.card)));
}

function coachDialog(ev, en) {
  const used = Object.keys(ev.details.elementFactors);
  let grid;
  const d = openDialog(`
    <h3>Coach card: ${esc(en.name)}</h3>
    <p class="muted small">Elements in swimming order with the declared DD. This event uses ${esc(used.join(", "))}. You can paste rows from Excel.</p>
    <div id="els"></div><div id="ddsum" class="ddsum"></div>
    ${ev.started ? `<label for="why">Reason (needed once there are marks)</label><input id="why">` : ""}`,
    (dd) => post("coach-card", { id: ev.id, entryId: en.id, stamp: en.stamp, elements: grid.rows().map(({ code, dd: v }) => ({ code, dd: v })), reason: $("#why", dd)?.value }),
    async () => {
      await refresh();
      // Straight on to the next routine that has no card yet, in draw order.
      const now = eventNow();
      const next = [...(now?.entries ?? [])].sort((a, b) => (a.draw ?? 999) - (b.draw ?? 999)).find((e) => !e.scratched && !e.elements.length);
      if (!en.elements.length && next) coachDialog(now, next);
    });
  d.classList.add("wide");
  const sum = () => {
    const rows = grid.rows(), dds = rows.map((r) => Number(r.dd.trim().replace(",", ".") || NaN));
    $("#ddsum", d).textContent = rows.length ? `${s(rows.length, "element")}, declared DD ${dds.some(Number.isNaN) ? "not complete" : dds.reduce((a, b) => a + b, 0).toFixed(3)}` : "";
  };
  grid = makeGrid($("#els", d), { cols: [{ key: "code", label: "Element", placeholder: used[0] === "TRE" ? "TRE1a" : used[0] }, { key: "dd", label: "DD", width: "110px" }], rows: en.elements, minRows: 4, ordered: true, words: true, addLabel: "Add element", onChange: () => sum() });
  sum();
  $("input", $("#els", d)).focus();
}

start();
