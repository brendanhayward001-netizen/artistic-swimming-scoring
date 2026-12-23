// The chief recorder's view of one routine event: the ranking, and one routine in full.
import { esc, api } from "/common.js";
import { COMPONENTS, ERRORS, PANEL_NAMES, cell } from "/routine-common.js";

let picked = {};   // eventId -> entryId shown in full

const rankText = (e) => (e.status === "ranked" ? e.rank : e.status === "unranked" ? `<span title="${esc(e.rankedNote ?? "")}">NR</span>` : e.status === "scratched" ? "SCR" : "…");
const seatName = (panel, seat) => `${PANEL_NAMES[panel]} ${panel === "D" ? "" : "J"}${seat}`;
const byDraw = (a, b) => (a.draw ?? 99) - (b.draw ?? 99);

function shown(ev) {
  return ev.entries.find((e) => e.id === picked[ev.id])
    ?? ev.entries.filter((e) => e.status === "incomplete").sort(byDraw)[0]
    ?? ev.entries[0];
}

export function routineMain(ev) {
  const e = shown(ev);
  return `<div class="stack">
    <div class="card grid-wrap">
      <table class="grid">
        <thead><tr><th>Rank</th><th>Draw</th><th>Routine</th><th>Elements</th><th>Artistic</th>${ev.panels.S.length ? "<th>Sync</th>" : ""}<th>Pen</th><th>Total</th><th></th></tr></thead>
        <tbody>${ev.entries.map((x) => `<tr class="pickrow ${x.status} ${x.id === e?.id ? "on" : ""}" data-pick="${esc(x.id)}">
          <td class="rank">${rankText(x)}</td><td>${x.draw ?? "–"}</td>
          <td class="name"><div>${esc(x.name)}</div><div>${x.club === x.name ? "" : esc(x.club)}</div></td>
          <td>${x.routine.elementsTotal ?? ""}</td><td>${x.routine.artisticTotal ?? ""}</td>
          ${ev.panels.S.length ? `<td>${x.routine.syncDeduction ? `-${x.routine.syncDeduction}` : ""}</td>` : ""}
          <td>${x.penalties.length ? `-${x.penaltyTotal}` : ""}</td>
          <td class="total">${x.total ?? (x.status === "incomplete" ? `<span class="pill bad">${x.routine.waiting.length} card${x.routine.waiting.length === 1 ? "" : "s"} to come</span>` : "")}</td>
          <td><div class="actions">
            ${x.status !== "scratched" ? `<button data-act="penalty" data-entry="${esc(x.id)}">Penalty</button>` : ""}
            <button data-act="scratch" data-entry="${esc(x.id)}">${x.status === "scratched" ? "Reinstate" : "Scratch"}</button>
            ${x.status !== "scratched" ? `<button data-act="rank" data-entry="${esc(x.id)}">${x.status === "unranked" ? "Rank" : "Don't rank"}</button>` : ""}
          </div></td></tr>`).join("")}</tbody>
      </table>
    </div>
    ${e && e.status !== "scratched" ? detail(ev, e) : ""}
  </div>`;
}

function detail(ev, e) {
  const r = e.routine;
  const waiting = new Set(r.waiting.map((w) => w.panel + w.seat));
  const chips = ["E", "A", "S", "D"].flatMap((p) => ev.panels[p].map((name, i) => {
    const cls = waiting.has(p + (i + 1)) ? "wait" : name ? "in" : "avg";
    const mark = { wait: "waiting", in: "✓", avg: p === "D" ? "no controller" : "no judge, average used" }[cls];
    return `<button class="${cls}" data-card="${p}${i + 1}" title="${esc(name || "No judge")}. Click to enter or correct this card.">${seatName(p, i + 1)} ${mark}</button>`;
  }));
  const marks = (row, panel, i) => row.marks.map((m, s) => {
    const cls = m === null ? "missing" : row.cancelled.includes(s) ? "cancel" : "";
    const filled = row.filled.includes(s);
    return `<td class="m ${cls}" data-slot="${panel}${i}" data-seat="${s + 1}" title="${esc(ev.panels[panel][s] || "No judge")}${filled ? " (average of the other judges)" : ""}"><span class="${filled ? "filled" : ""}">${cell(m)}</span></td>`;
  }).join("");
  const pens = (i) => e.penalties.filter((p) => (p.figure ?? null) === i).map((p) => `<div>-${esc(p.points)} <button data-rmpen="${esc(p.id)}" data-entry="${esc(e.id)}" title="Remove: ${esc(p.reason)}">×</button></div>`).join("");
  const n = ev.panels.E.length, nd = ev.panels.D.length;
  const voteText = { confirmed: "✓", base: "BM", absent: "·" };
  const votes = (el, i) => el.votes.map((v, s) => `<td class="m ${v === null ? "missing" : v === "base" ? "base" : ""}" data-slot="D${i}" data-seat="${s + 1}" title="${esc(ev.panels.D[s] || "No controller")}: ${v === null ? "not received" : v === "base" ? "base mark" : v === "absent" ? "no decision" : "confirmed"}">${v === null ? "–" : voteText[v]}</td>`).join("");
  const judgesHead = Array.from({ length: n }, (_, i) => `<th>J${i + 1}</th>`).join("");
  return `
    <div class="card grid-wrap">
      <h2 style="margin:0;font-size:18px">${e.draw ?? "–"}. ${esc(e.name)} ${e.total ? `<span class="muted">Total</span> ${e.total}` : ""}</h2>
      <div class="seats">${chips.join("")}</div>
      <table class="grid detail">
        <tr class="sec"><th>Elements</th><th>Factor</th><th>DD</th>${ev.panels.D.map((_, i) => `<th title="Difficulty controller ${i + 1}">D${i + 1}</th>`).join("")}<th>Decision</th>${judgesHead}<th>Score</th><th>Pen</th></tr>
        ${r.elements.map((el, i) => `<tr><td class="name">${i + 1}. ${esc(el.code)}</td><td>${esc(el.factor)}</td><td>${esc(el.dd)}</td>
          ${votes(el, i)}<td class="${el.decision === "base" ? "base" : ""}">${el.decision === null ? "" : el.decision === "confirmed" ? "Confirmed" : `Base ${esc(el.awardedDd)}`}</td>
          ${marks(el, "E", i)}<td class="score">${el.score ?? ""}</td><td>${pens(i)}</td></tr>`).join("")}
        <tr class="sum"><td class="name">Elements total</td><td></td><td>${r.declaredDd}</td><td colspan="${nd + 1}">${r.awardedDd ? `Awarded ${r.awardedDd}` : ""}</td><td colspan="${n}"></td><td>${r.elementsTotal ?? ""}</td><td>${pens(null)}</td></tr>
        <tr class="sec"><th>Artistic Impression</th><th>Factor</th><th colspan="${nd + 2}"></th>${judgesHead}<th>Score</th><th></th></tr>
        ${r.artistic.map((a, i) => `<tr><td class="name">${esc(COMPONENTS[a.component])}</td><td>${esc(a.factor)}</td><td colspan="${nd + 2}"></td>${marks(a, "A", i)}<td class="score">${a.score ?? ""}</td><td></td></tr>`).join("")}
        <tr class="sum"><td class="name">Artistic total</td><td colspan="${n + nd + 3}"></td><td>${r.artisticTotal ?? ""}</td><td></td></tr>
        ${r.sync ? `<tr class="sec"><th>Synchronisation</th><th>Points</th><th colspan="${nd + 2}"></th>${r.sync[0].counts.map((_, s) => `<th>J${s + 1}</th>`).join("")}<th colspan="${n - r.sync[0].counts.length}"></th><th>Score</th><th></th></tr>
        ${r.sync.map((k, i) => `<tr><td class="name">${ERRORS[k.error]}</td><td>${esc(k.points)}</td><td colspan="${nd + 2}"></td>${k.counts.map((c, s) => `<td class="m ${c === null ? "missing" : ""}" data-slot="S${i}" data-seat="${s + 1}" title="${esc(ev.panels.S[s])}">${cell(c)}</td>`).join("")}<td colspan="${n - k.counts.length}"></td><td class="score">${k.score ?? ""}</td><td></td></tr>`).join("")}
        <tr class="sum"><td class="name">Taken off</td><td colspan="${n + nd + 3}"></td><td>${r.syncDeduction ? `-${r.syncDeduction}` : ""}</td><td></td></tr>` : ""}
      </table>
      <p class="small muted">D1 to D${nd} are the difficulty controllers: ✓ confirmed, BM base mark. An element gets the base mark when at least 2 of them say so. Click a mark, or a judge's button, to correct or enter it. Struck through = cancelled high and low. Italic = average of the other judges. Red = not received yet.</p>
    </div>`;
}

/** h: { dialog(html, onSave), token, render } */
export function bindRoutine(app, ev, h) {
  const e = shown(ev);
  app.querySelectorAll("[data-pick]").forEach((r) => r.onclick = (x) => { if (x.target.closest("button")) return; picked[ev.id] = r.dataset.pick; h.render(); });
  app.querySelectorAll("td[data-slot]").forEach((td) => td.onclick = () => cardDialog(ev, e, h, td.dataset.slot[0], Number(td.dataset.seat), Number(td.dataset.slot.slice(1))));
  app.querySelectorAll("[data-card]").forEach((b) => b.onclick = () => cardDialog(ev, e, h, b.dataset.card[0], Number(b.dataset.card.slice(1)), null));
}

/** Correct one value (index given) or a whole card, with one reason. */
function cardDialog(ev, e, h, panel, seat, index) {
  const r = e.routine;
  const all = panel === "E" ? r.elements.map((x, i) => [`${i + 1}. ${x.code}`, x.filled.includes(seat - 1) ? "AVG" : x.marks[seat - 1]])
    : panel === "D" ? r.elements.map((x, i) => [`${i + 1}. ${x.code} (DD ${x.dd})`, x.votes[seat - 1]])
    : panel === "A" ? r.artistic.map((x) => [COMPONENTS[x.component], x.filled.includes(seat - 1) ? "AVG" : x.marks[seat - 1]])
    : r.sync.map((x) => [ERRORS[x.error], x.counts[seat - 1]]);
  const vacant = !ev.panels[panel][seat - 1];
  const rows = all.map(([label, value], i) => ({ label, value, i })).filter((x) => index === null || x.i === index);
  const who = ev.panels[panel][seat - 1] || "nobody in this seat";
  const input = (x) => panel === "D"
    ? `<select data-i="${x.i}"><option value="">Not received</option><option value="confirmed" ${x.value === "confirmed" ? "selected" : ""}>Confirmed</option><option value="base" ${x.value === "base" ? "selected" : ""}>Base mark</option><option value="absent" ${x.value === "absent" ? "selected" : ""}>No decision</option></select>`
    : `<input data-i="${x.i}" inputmode="decimal" value="${esc(x.value ?? "")}">`;
  const avg = (panel === "E" || panel === "A") && !vacant;
  const d = h.dialog(`
    <h3>${rows.every((x) => x.value === null) ? "Enter" : "Correct"} ${index === null ? "card" : "mark"}</h3>
    <div class="muted">${esc(e.name)} · ${seatName(panel, seat)}: ${esc(who)}</div>
    <div class="cardinputs" style="margin-top:12px">${rows.map((x) => `<span>${esc(x.label)}</span>${input(x)}`).join("")}</div>
    <p class="muted small">${panel === "D" ? "No decision = this controller was missing. At least 2 controllers must decide." : `Blank = remove.${avg ? " AVG = use the average of the other judges." : ""}`}</p>
    ${avg && index === null ? `<button type="button" id="useavg">Judge missing: use the average</button>` : ""}
    ${panel === "D" && !vacant && index === null ? `<button type="button" id="useavg">Controller missing: no decisions</button>` : ""}
    <label>Reason (required, printed on the next results version)</label><textarea id="why" rows="2" required minlength="3"></textarea>`,
    (dd) => {
      const changes = [...dd.querySelectorAll("[data-i]")].map((el) => {
        const i = Number(el.dataset.i), value = el.value.trim();
        return { slot: `${panel}${i}`, value: value || null, was: all[i][1] };
      }).filter((c) => c.value !== c.was).map(({ was, ...c }) => c);
      return api("/api/recorder/correct-card", { method: "POST", token: h.token(), body: { eventId: ev.id, entryId: e.id, seat, changes, reason: dd.querySelector("#why").value } });
    });
  const useAvg = d.querySelector("#useavg");
  if (useAvg) useAvg.onclick = () => d.querySelectorAll("[data-i]").forEach((el) => { el.value = panel === "D" ? "absent" : "AVG"; });
}
