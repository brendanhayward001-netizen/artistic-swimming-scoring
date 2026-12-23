// Judge tablet. Every mark is saved on the tablet first (localStorage outbox) and
// resent until the server confirms it, so a Wi-Fi dropout never loses a score.
import { $, esc, api, uuid, fmtClock } from "/common.js";
import { renderRoutine, resetRoutineScreen, restoreDraft } from "/routine-tablet.js";

const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
  del: (k) => localStorage.removeItem(k),
};

let session = LS.get("judge.session", null);
let lineup = LS.get("judge.lineup", null);
let outbox = LS.get("judge.outbox", []);   // [{submissionId, eventId, seat, figure, entryId, value, enteredAt}], or for a routine card {.., panel, seat, entryId, values}
let notes = LS.get("judge.notes", {});     // "figure|entryId" -> message about a mark the server did not accept
let fig = LS.get("judge.fig", 0);          // figure being judged; one panel judges every figure
let current = null, whole = null, tenth = null;
let lastContact = 0, lastFail = 0, sending = false, needLogin = false, acks = 0;

const app = $("#app");
const mine = (o) => session && o.eventId === session.eventId && o.seat === session.seat && (o.panel ?? null) === (session.panel ?? null);
const saveOutbox = () => LS.set("judge.outbox", outbox);

if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});

// ---------- login ----------

async function showLogin(msg = "") {
  app.innerHTML = `<div class="login card"><h1>Judge login</h1><div class="muted">Connecting to the scoring server…</div></div>`;
  let setup;
  try { setup = await api("/api/setup"); } catch {
    app.innerHTML = `<div class="login card"><h1>Judge login</h1><p class="error">Can't reach the scoring server. Check the tablet is on the competition Wi-Fi.</p><button class="primary" id="retry">Try again</button></div>`;
    $("#retry").onclick = () => showLogin();
    return;
  }
  if (!setup.events.length) {
    app.innerHTML = `<div class="login card"><h1>Judge login</h1><p>No events have been set up yet. The chief recorder adds them on the laptop.</p><button class="primary" id="retry">Try again</button></div>`;
    $("#retry").onclick = () => showLogin();
    return;
  }
  const pending = outbox.length;
  app.innerHTML = `
  <form class="login card" id="f">
    <h1>Judge login</h1>
    <div class="muted">${esc(setup.competition.name)}</div>
    ${pending ? `<p class="pill warn">${pending} item(s) on this tablet still waiting to be sent. Log in to the same seat to send them.</p>` : ""}
    <label>Event</label><select id="ev">${setup.events.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}</option>`).join("")}</select>
    <label>Judge seat</label><select id="seat"></select>
    <label>Your PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="off">
    <button class="primary">Start judging</button>
    <div class="error" id="err">${esc(msg)}</div>
  </form>`;
  const fill = () => {
    const ev = setup.events.find((e) => e.id === $("#ev").value);
    if (ev.kind === "routine") {
      $("#seat").innerHTML = ev.panels.filter((p) => p.judges.some(Boolean)).map((p) => `<optgroup label="${esc(p.name)}">${p.judges.map((n, i) => (n ? `<option value="${p.id}${i + 1}">${esc(p.name)} ${p.id === "D" ? "controller " : "J"}${i + 1}: ${esc(n)}</option>` : "")).join("")}</optgroup>`).join("");
      return;
    }
    $("#seat").innerHTML = ev.judges.map((n, i) => (n ? `<option value="${i + 1}">J${i + 1} ${esc(n)}</option>` : "")).join("");
  };
  $("#ev").onchange = fill; fill();
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    if (!$("#seat").value) { $("#err").textContent = "No judges have been assigned to this event yet. Ask the chief recorder."; return; }
    const [, panel, seat] = /^([EASD]?)(\d+)$/.exec($("#seat").value);
    try {
      const r = await api("/api/login", { method: "POST", body: { role: "judge", eventId: $("#ev").value, ...(panel ? { panel } : {}), seat: Number(seat), pin: $("#pin").value } });
      session = r; LS.set("judge.session", r); needLogin = false;
      lineup = null; current = null; fig = 0; LS.set("judge.fig", 0); resetRoutineScreen();
      await refreshLineup();
      render();
    } catch (err) { $("#err").textContent = err.message; }
  };
}

// ---------- sync ----------

/** Returns true when the line-up changed. */
async function refreshLineup() {
  const before = acks, who = session;
  try {
    const fresh = await api("/api/judge/lineup", { token: session.token });
    lastContact = Date.now();
    // Answers from before the last confirmed send, or for another login, are out of date.
    if (before !== acks || who !== session) return false;
    const changed = JSON.stringify(fresh) !== JSON.stringify(lineup);
    lineup = fresh; LS.set("judge.lineup", lineup);
    return changed;
  } catch (e) { if (e.status === 401) needLogin = true; else lastFail = Date.now(); }
}

async function flush() {
  const batch = outbox.filter(mine);
  if (sending || !batch.length || needLogin) return;
  sending = true;
  const who = session;
  try {
    const routine = !!session.panel;
    const submissions = batch.map(({ submissionId, entryId, figure, value, values, enteredAt }) => ({ submissionId, entryId, enteredAt, ...(routine ? { values } : { figure, value }) }));
    const { results } = await api(routine ? "/api/judge/cards" : "/api/judge/marks", { method: "POST", token: session.token, body: { submissions } });
    lastContact = Date.now(); acks++;
    for (const r of results) {
      const item = outbox.find((o) => o.submissionId === r.submissionId);
      if (!item) continue;
      if (routine) {
        const key = `card|${item.entryId}`;
        if (r.status === "accepted") {
          if (who === session && lineup) lineup.cards[item.entryId] = { values: item.values, submissionId: r.submissionId, by: session.name };
          delete notes[key];
        } else {
          notes[key] = `Your card was not accepted: ${r.message}`;
          if (r.status === "rejected") restoreDraft(item);
        }
      } else if (r.status === "accepted") {
        lineup.myMarks[`${item.figure}|${item.entryId}`] = { value: r.value, submissionId: r.submissionId, source: "tablet" };
        delete notes[`${item.figure}|${item.entryId}`];
      } else {
        notes[`${item.figure}|${item.entryId}`] = `Your ${item.value} was not accepted: ${r.message}`;
      }
      outbox = outbox.filter((o) => o !== item);   // accepted, or refused for good: either way stop resending
    }
    saveOutbox(); LS.set("judge.notes", notes); LS.set("judge.lineup", lineup);
  } catch (e) {
    if (e.status !== 401) lastFail = Date.now();
    if (e.status === 401 && who === session) needLogin = true;       // keep the outbox; it resends after logging in again
    return updateStatus();
  } finally { sending = false; }
  render();
}

setInterval(flush, 2000);
setInterval(async () => { if (session && !needLogin) { if (await refreshLineup()) render(); else updateStatus(); } }, 8000);
setInterval(() => updateStatus(), 1000);

// ---------- scoring screen ----------

function markOf(entryId, f = fig) {
  const pending = outbox.find((o) => mine(o) && o.figure === f && o.entryId === entryId);
  if (pending) return { value: pending.value, state: "pending" };
  const m = lineup?.myMarks?.[`${f}|${entryId}`];
  if (m) return { value: m.value, state: m.source === "recorder" ? "recorder" : "confirmed" };
  return null;
}

function nextUnscored(f = fig) {
  return lineup.entries.find((e) => !e.scratched && !markOf(e.id, f))?.id ?? null;
}
const swimming = () => lineup.entries.filter((e) => !e.scratched);
const doneCount = (f) => swimming().filter((e) => markOf(e.id, f)).length;
function setFig(f) { fig = f; LS.set("judge.fig", f); current = nextUnscored() ?? lineup.entries[0]?.id; whole = tenth = null; render(); }

function updateStatus() {
  const el = $("#status");
  if (!el) return;
  const waiting = outbox.filter(mine).length;
  const online = lastContact > lastFail && Date.now() - lastContact < 12000;
  el.innerHTML = needLogin
    ? `<span class="pill bad">Logged out by server</span> <button id="relog">Log in again</button>`
    : `<span class="pill ${online ? "ok" : "bad"}">${online ? "Connected" : "No connection"}</span>
       ${waiting ? `<span class="pill warn">${waiting} saved on tablet, sending…</span>` : `<span class="pill grey">${session.panel ? "No cards waiting to send" : "All marks sent"}</span>`}`;
  if ($("#relog")) $("#relog").onclick = () => showLogin("Log in again to send the marks saved on this tablet.");
}

function render() {
  if (!session || !lineup) return;
  if (lineup.kind === "routine") return renderRoutine(routineContext());
  if (!(fig >= 0 && fig < lineup.figures.length)) fig = 0;
  if (!current || !lineup.entries.some((e) => e.id === current)) current = nextUnscored() ?? lineup.entries[0]?.id;
  const figDone = swimming().length > 0 && doneCount(fig) === swimming().length;
  const en = lineup.entries.find((e) => e.id === current);
  const m = en && markOf(en.id);
  const value = whole === null ? "" : `${whole}.${tenth ?? "_"}`;
  const canSend = en && !en.scratched && !m && whole !== null && tenth !== null;
  const stateText = (mk) => ({ pending: "Saved on tablet, sending…", confirmed: "Received by the recorder ✓", recorder: "Entered by the chief recorder" })[mk.state];

  app.innerHTML = `
  ${topbar(`J${lineup.seat} ${lineup.judge}`)}
  <div class="figtabs">${lineup.figures.map((f, i) => {
    const done = doneCount(i), all = swimming().length;
    return `<button data-fig="${i}" class="${i === fig ? "active" : ""}"><strong>${i + 1}. ${esc(f.name)}</strong> <span class="muted">DD ${esc(f.dd)}</span><br><span class="pill ${done === all ? "ok" : "grey"}">${done}/${all}</span></button>`;
  }).join("")}</div>
  <div class="judge">
    <div class="card swimmers">
      ${lineup.entries.map((e) => {
        const mk = markOf(e.id);
        const icon = !mk ? "" : mk.state === "pending" ? `<span class="pill warn">sending</span>` : `<span class="pill ok">✓</span>`;
        return `<div class="swimmer ${e.id === current ? "current" : ""} ${e.scratched ? "scratched" : ""}" data-id="${esc(e.id)}">
          <div class="draw">${e.draw ?? "–"}</div>
          <div class="who"><div>${esc(e.name)}</div><div>${e.scratched ? "Scratched" : esc(e.club)}</div></div>
          ${notes[`${fig}|${e.id}`] ? `<span class="pill bad">!</span>` : ""}${icon}<div class="mark">${mk ? esc(mk.value) : ""}</div>
        </div>`;
      }).join("")}
    </div>
    <div class="scorer">
      ${en ? `
      <div class="card">
        <div class="muted">Draw ${en.draw ?? "–"}</div>
        <div class="name">${esc(en.name)}</div>
        <div class="muted">${esc(en.club)}</div>
      </div>
      ${en.scratched ? `<div class="card"><span class="pill grey">Scratched</span> This swimmer is not swimming.</div>` : m ? `
        <div class="display">${esc(m.value)}</div>
        <div class="state-line">${stateText(m)}. To change it, ask the chief recorder.</div>
        ${notes[`${fig}|${en.id}`] ? `<div class="pill bad">${esc(notes[`${fig}|${en.id}`])}</div>` : ""}
        ${figDone && fig + 1 < lineup.figures.length
          ? `<button class="primary send" id="nextfig">Figure ${fig + 1} done · go to figure ${fig + 2}</button>`
          : figDone ? `<div class="pill ok">All figures done for this event.</div>` : `<button class="primary send" id="next">Next swimmer</button>`}
      ` : `
        <div class="display ${value ? "" : "empty"}">${value || "0.0"}</div>
        <div class="keys whole">${Array.from({ length: 11 }, (_, i) => `<button data-w="${i}" class="${whole === i ? "on" : ""}">${i}</button>`).join("")}</div>
        <div class="keys tenth">${Array.from({ length: 10 }, (_, i) => `<button data-t="${i}" class="${tenth === i ? "on" : ""}" ${whole === 10 && i > 0 ? "disabled" : ""}>.${i}</button>`).join("")}</div>
        <button class="primary send" id="send" ${canSend ? "" : "disabled"}>${canSend ? `Send ${whole}.${tenth} for ${esc(en.name.split(" ")[0])}` : "Choose a mark"}</button>
      `}` : `<div class="card">No swimmers in this event yet.</div>`}
    </div>
  </div>`;

  updateStatus();
  app.querySelectorAll(".swimmer").forEach((row) => row.onclick = () => { current = row.dataset.id; whole = tenth = null; render(); });
  app.querySelectorAll("[data-w]").forEach((b) => b.onclick = () => { whole = Number(b.dataset.w); if (whole === 10) tenth = 0; render(); });
  app.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { tenth = Number(b.dataset.t); render(); });
  app.querySelectorAll("[data-fig]").forEach((b) => b.onclick = () => setFig(Number(b.dataset.fig)));
  if ($("#nextfig")) $("#nextfig").onclick = () => setFig(fig + 1);
  if ($("#next")) $("#next").onclick = () => { current = nextUnscored() ?? current; render(); };
  if ($("#send")) $("#send").onclick = () => {
    outbox.push({ submissionId: uuid(), eventId: session.eventId, figure: fig, seat: session.seat, entryId: en.id, value: `${whole}.${tenth}`, enteredAt: new Date().toISOString() });
    saveOutbox();                      // on the tablet before anything goes over Wi-Fi
    whole = tenth = null;
    current = nextUnscored() ?? current;
    render();
    flush();
  };
  bindLogout();
}

function topbar(who) {
  return `<div class="topbar">
    <h1>${esc(lineup.event.title)}</h1>
    <span class="pill grey">${esc(who)}</span>
    <div class="spacer"></div><span id="status"></span>
    <button id="logout">Log out</button>
  </div>`;
}

function routineContext() {
  return {
    app, session, lineup, notes,
    topbar: topbar(`${lineup.panelName}${lineup.panel === "D" ? "" : ` J${lineup.seat}`} · ${lineup.judge}`),
    cardOf(entryId) {
      const pending = outbox.find((o) => mine(o) && o.entryId === entryId);
      if (pending) return { values: pending.values, state: "pending" };
      const c = lineup.cards[entryId];
      return c ? { ...c, state: "confirmed" } : null;
    },
    send(entryId, values) {
      delete notes[`card|${entryId}`]; LS.set("judge.notes", notes);
      outbox.push({ submissionId: uuid(), eventId: session.eventId, panel: session.panel, seat: session.seat, entryId, values, enteredAt: new Date().toISOString() });
      saveOutbox();                    // on the tablet before anything goes over Wi-Fi
      flush();
    },
    afterRender() { updateStatus(); bindLogout(); },
  };
}

function bindLogout() {
  $("#logout").onclick = () => {
    const waiting = outbox.filter(mine).length;
    if (waiting && !app.querySelector("#logout").dataset.armed) {
      $("#logout").dataset.armed = "1";
      $("#logout").textContent = `${waiting} unsent. Tap again to log out anyway`;
      return;
    }
    session = null; lineup = null; LS.del("judge.session"); LS.del("judge.lineup");
    showLogin(waiting ? `${waiting} item(s) kept on this tablet. Log in to the same seat to send them.` : "");
  };
}

// ---------- start ----------
(async () => {
  if (!session) return showLogin();
  if (lineup) render();                 // works from the cached line-up even with no Wi-Fi
  await refreshLineup();
  if (!lineup) return showLogin(needLogin ? "Please log in again." : "");
  render(); flush();
})();
