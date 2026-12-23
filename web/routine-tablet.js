// Routine cards on the tablet: elements, Artistic Impression, synchronisation and
// difficulty. A seat fills in one card per routine. The draft is saved on the tablet
// at every tap and can be changed until it is sent; once sent it is final.
import { $, esc } from "/common.js";

const DRAFTS = "judge.drafts";
let drafts = JSON.parse(localStorage.getItem(DRAFTS) ?? "{}");
let current = null, row = null, whole = null, confirming = false;

export function resetRoutineScreen() { current = null; row = null; whole = null; confirming = false; }

const COMPONENTS = ["Choreography & Musicality", "Performance", "Transitions"];
const ERRORS = ["Small", "Obvious", "Major"];
const KINDS = ["small", "obvious", "major"];
const PROMPT = { E: "Mark each element", A: "Mark the three components", S: "Tap for every error you see", D: "Confirm each element, or give it the base mark" };

/** ctx: { app, session, lineup, notes, topbar, cardOf(entryId), send(entryId, values), afterRender() } */
export function renderRoutine(ctx) {
  const { app, session, lineup, notes } = ctx;
  const panel = lineup.panel;
  const swimming = lineup.entries.filter((e) => !e.scratched);
  const next = () => swimming.find((e) => !ctx.cardOf(e.id));
  const select = (id) => { current = id; row = null; whole = null; confirming = false; };
  if (!lineup.entries.some((e) => e.id === current)) select((next() ?? lineup.entries[0])?.id);
  const en = lineup.entries.find((e) => e.id === current);
  const card = en && ctx.cardOf(en.id);
  const rows = !en ? [] : panel === "A" ? COMPONENTS : panel === "S" ? ERRORS : en.elements.map((el) => el.code);

  const key = `${session.eventId}|${panel}${panel === "D" ? 1 : session.seat}|${current}`;
  const blank = () => rows.map(() => (panel === "S" ? "0" : null));
  const values = card ? card.values : drafts[key]?.length === rows.length ? drafts[key] : blank();
  const setValues = (v) => { drafts[key] = v; localStorage.setItem(DRAFTS, JSON.stringify(drafts)); };
  // Opening a routine, also after a reload, carries on at the first element without a mark.
  if (row === null || row >= rows.length) row = Math.max(0, values.indexOf(null));
  const left = values.filter((v) => v === null).length;
  const started = !card && !!drafts[key]?.some((v) => v !== null && v !== "0");
  const note = notes[`card|${current}`] ?? card?.note;
  const show = (v) => (v === null || v === undefined ? "" : v === "AVG" ? "avg" : v === "confirmed" ? "Confirmed" : v.startsWith("base") ? "Base mark" : v);

  const list = lineup.entries.map((e) => {
    const c = ctx.cardOf(e.id);
    return `<div class="swimmer ${e.id === current ? "current" : ""} ${e.scratched ? "scratched" : ""}" data-id="${esc(e.id)}">
      <div class="draw">${e.draw ?? "–"}</div>
      <div class="who"><div>${esc(e.name)}</div><div>${e.scratched ? "Scratched" : e.club === e.name ? "" : esc(e.club)}</div></div>
      ${notes[`card|${e.id}`] ? `<span class="pill bad">!</span>` : ""}${!c ? "" : c.state === "pending" ? `<span class="pill warn">sending</span>` : `<span class="pill ok">✓</span>`}
    </div>`;
  }).join("");

  const nextUp = card && next();
  const stateText = card && (card.state === "pending" ? "Saved on this tablet, sending…" : `Received by the recorder ✓${panel === "D" ? ` Sent by ${esc(card.by)}.` : ""}`);
  const foot = card ? `
      <div class="state-line">${stateText} To change it, ask the chief recorder.</div>
      ${nextUp ? `<button class="primary send" id="next">Next routine: ${nextUp.draw ?? ""} ${esc(nextUp.name)}</button>` : `<div class="pill ok">All routines done for this event.</div>`}`
    : confirming ? `
      <div class="confirm"><strong>Send this card for ${esc(en.name)}?</strong> ${esc(summary())} You can't change it afterwards.
        <div class="row"><button id="back">Go back</button><button class="primary" id="really">Send</button></div></div>`
    : `<button class="primary send" id="send" ${left ? "disabled" : ""}>${left ? `${left} still to do` : "Check and send"}</button>`;

  function summary() {
    if (panel === "S") return `${values[0]} small, ${values[1]} obvious, ${values[2]} major.`;
    if (panel === "D") { const b = rows.filter((_, i) => values[i] !== "confirmed"); return b.length ? `Base mark for ${values.flatMap((v, i) => (v === "confirmed" ? [] : [`${i + 1}. ${rows[i]}`])).join(", ")}.` : "Every element confirmed."; }
    return values.join("  ·  ");
  }

  let body = "";
  if (!en) body = `<div class="card">No routines in this event yet.</div>`;
  else if (en.scratched) body = `<div class="card"><span class="pill grey">Scratched</span> This routine is not swimming.</div>`;
  else if (!rows.length) body = `<div class="card">The coach card for this routine has not been entered yet.</div>`;
  else if (panel === "S") body = `
      <div class="counters">${rows.map((r, i) => `
        <div class="counter err-${KINDS[i]}">
          <button class="plus" data-tap="plus" data-i="${i}" ${card || confirming ? "disabled" : ""}><span class="n">${esc(show(values[i]))}</span><span>${r}</span><span class="muted small">-${esc(lineup.syncDeductions[KINDS[i]])} each</span></button>
          ${card ? "" : `<button class="minus" data-tap="minus" data-i="${i}" ${confirming || values[i] === "0" ? "disabled" : ""}>Undo one</button>`}
        </div>`).join("")}</div>${foot}`;
  else if (panel === "D") body = `
      <div class="card rows">${rows.map((r, i) => `
        <div class="mrow"><span class="no">${i + 1}</span><span class="what">${esc(r)} <span class="muted">DD ${esc(en.elements[i].dd)}</span></span>
          ${card ? `<span class="pill ${values[i] === "confirmed" ? "ok" : "bad"}">${show(values[i])}</span>` : `
          <button data-tap="dd" data-i="${i}" data-v="confirmed" class="dd ${values[i] === "confirmed" ? "yes" : ""}" ${confirming ? "disabled" : ""}>Confirm</button>
          <button data-tap="dd" data-i="${i}" data-v="base" class="dd ${values[i] === "base" ? "no" : ""}" ${confirming ? "disabled" : ""}>Base mark</button>`}
        </div>`).join("")}</div>
      ${!card && left && !confirming ? `<button id="rest">Confirm the other ${left}</button>` : ""}${foot}`;
  else body = `
      <div class="markcard">
        <div class="card rows">${rows.map((r, i) => `
          <div class="mrow tap ${!card && i === row ? "on" : ""}" ${card || confirming ? "" : `data-tap="row" data-i="${i}"`}><span class="no">${i + 1}</span><span class="what">${esc(r)}</span>
            <span class="val">${!card && i === row && whole !== null ? `${whole}.__` : esc(show(values[i])) || "–"}</span></div>`).join("")}</div>
        ${card ? "" : `<div class="pad">
          <div class="padfor">${row + 1}. ${esc(rows[row])}</div>
          <div class="keys w3">${Array.from({ length: 11 }, (_, i) => `<button data-tap="whole" data-v="${i}" class="${whole === i ? "on" : ""}" ${confirming ? "disabled" : ""}>${i}</button>`).join("")}</div>
          <div class="keys w4">${["00", "25", "50", "75"].map((q) => `<button data-tap="quarter" data-v="${q}" ${whole === null || confirming ? "disabled" : ""}>.${q}</button>`).join("")}</div>
        </div>`}
      </div>${foot}`;

  app.innerHTML = `
  ${ctx.topbar}
  <div class="judge routine">
    <div class="card swimmers">${list}</div>
    <div class="scorer">
      ${en ? `<div class="card headcard"><div><div class="name">${en.draw ?? "–"}. ${esc(en.name)}</div><div class="muted">${en.club === en.name ? "" : esc(en.club)}</div></div>
        <div class="muted right">${en.scratched ? "" : card ? "" : started ? "Not sent yet. Saved on this tablet." : PROMPT[panel]}</div></div>` : ""}
      ${note ? `<div class="notice">${esc(note)}</div>` : ""}
      ${body}
    </div>
  </div>`;
  ctx.afterRender();

  const again = () => renderRoutine(ctx);
  // Taps act on finger-down, so a screen refresh in the middle of a tap can't lose a count.
  const tap = (b) => {
    const i = Number(b.dataset.i), v = [...values];
    switch (b.dataset.tap) {
      case "plus": v[i] = String(Math.min(999, Number(v[i]) + 1)); setValues(v); break;
      case "minus": v[i] = String(Math.max(0, Number(v[i]) - 1)); setValues(v); break;
      case "dd": v[i] = b.dataset.v; setValues(v); break;
      case "row": row = i; whole = null; break;
      case "whole": whole = Number(b.dataset.v); if (whole === 10) enter("10.00"); break;
      case "quarter": enter(`${whole}.${b.dataset.v}`); break;
    }
    again();
    function enter(mark) {
      v[row] = mark; whole = null; setValues(v);
      const open = v.findIndex((x, k) => x === null && k > row);
      row = open >= 0 ? open : v.includes(null) ? v.indexOf(null) : row;
    }
  };
  app.querySelectorAll("[data-tap]").forEach((b) => {
    b.onpointerdown = (e) => { if (!b.disabled && e.isPrimary && e.button === 0) tap(b); };
    b.onclick = (e) => { if (e.detail === 0) tap(b); };   // keyboard and screen readers
  });
  app.querySelectorAll(".swimmer").forEach((r) => r.onclick = () => { select(r.dataset.id); again(); });
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on("#rest", () => { setValues(values.map((v) => v ?? "confirmed")); again(); });
  on("#send", () => { confirming = true; again(); });
  on("#back", () => { confirming = false; again(); });
  on("#next", () => { select(nextUp.id); again(); });
  on("#really", () => { confirming = false; ctx.send(en.id, values); dropDraft(key); again(); });
}

function dropDraft(key) { delete drafts[key]; localStorage.setItem(DRAFTS, JSON.stringify(drafts)); }

/** A card the server refused goes back to being a draft, so nothing keyed is lost. */
export function restoreDraft(item) {
  drafts[`${item.eventId}|${item.panel}${item.panel === "D" ? 1 : item.seat}|${item.entryId}`] ??= item.values;
  localStorage.setItem(DRAFTS, JSON.stringify(drafts));
}
