// Results sheet for a routine event: ranking first, then every routine judge by judge.
import { esc } from "/common.js";
import { COMPONENTS, ERRORS, PANEL_NAMES } from "/routine-common.js";

const place = (e) => (e.status === "ranked" ? e.rank : e.status === "unranked" ? "NR" : "SCR");
const club = (e) => (e.club === e.name ? "" : esc(e.club));

export function routineSheet(ev) {
  const sync = ev.panels.S.length > 0;
  const swam = ev.entries.filter((e) => e.status !== "scratched");
  const n = ev.panels.E.length;
  const marks = (row) => row.marks.map((m, s) => {
    const t = row.filled.includes(s) ? `<em>${m}</em>` : m;
    return row.cancelled.includes(s) ? `<td class="cx">(${t})</td>` : `<td>${t}</td>`;
  }).join("");
  const js = Array.from({ length: n }, (_, i) => `<th>J${i + 1}</th>`).join("");
  const pens = (e, i) => e.penalties.filter((p) => (p.figure ?? null) === i).map((p) => `-${esc(p.points)}`).join(" ");

  return `
    <table>
      <thead><tr><th>Rank</th><th>Draw</th><th class="l">Routine / Club</th><th>Elements</th><th>Artistic</th>${sync ? "<th>Sync</th>" : ""}<th>Pen</th><th>Total</th></tr></thead>
      <tbody>${ev.entries.map((e) => `<tr><td class="tot">${place(e)}</td><td>${e.draw ?? ""}</td>
        <td class="l"><strong>${esc(e.name)}</strong> <span class="muted">${club(e)}</span>${e.status === "unranked" && e.rankedNote ? `<br><em>Not ranked: ${esc(e.rankedNote)}</em>` : ""}${e.status === "scratched" ? " <em>Scratched</em>" : ""}</td>
        <td>${e.routine.elementsTotal ?? ""}</td><td>${e.routine.artisticTotal ?? ""}</td>${sync ? `<td>${e.routine.syncDeduction ? `-${e.routine.syncDeduction}` : ""}</td>` : ""}
        <td>${e.penalties.length ? `-${e.penaltyTotal}` : ""}</td><td class="tot">${e.total ?? ""}</td></tr>`).join("")}</tbody>
    </table>
    <div class="panels">${Object.entries(PANEL_NAMES).filter(([p]) => ev.panels[p].length).map(([p, name]) => `<div><strong>${name}</strong><br>${ev.panels[p].map((j, i) => `${p === "D" ? "" : `J${i + 1} `}${esc(j || (p === "D" ? "" : "average of the others"))}`).join("<br>")}</div>`).join("")}</div>
    ${swam.map((e) => {
      const r = e.routine;
      return `<div class="routine-block">
        <div class="head"><span>${place(e)}. ${esc(e.name)} <span class="muted small">Draw ${e.draw ?? "–"} ${club(e)}</span></span><span>${e.total}</span></div>
        <table>
          <tr><th class="l">Elements</th><th>Factor</th><th>Declared DD</th><th>DD</th>${js}<th>Score</th><th>Pen</th></tr>
          ${r.elements.map((el, i) => `<tr><td class="l">${i + 1}. ${esc(el.code)}</td><td>${esc(el.factor)}</td><td>${esc(el.dd)}</td><td>${el.decision === "confirmed" ? esc(el.awardedDd) : `<strong>${esc(el.awardedDd)} BM</strong>`}</td>${marks(el)}<td>${el.score}</td><td>${pens(e, i)}</td></tr>`).join("")}
          <tr class="sum"><td class="l">Elements total</td><td></td><td>${r.declaredDd}</td><td>${r.awardedDd}</td><td colspan="${n}"></td><td>${r.elementsTotal}</td><td>${pens(e, null)}</td></tr>
          ${r.artistic.map((a) => `<tr><td class="l">${esc(COMPONENTS[a.component])}</td><td>${esc(a.factor)}</td><td colspan="2"></td>${marks(a)}<td>${a.score}</td><td></td></tr>`).join("")}
          <tr class="sum"><td class="l">Artistic Impression total</td><td colspan="${n + 3}"></td><td>${r.artisticTotal}</td><td></td></tr>
          ${r.sync ? `${r.sync.map((k) => `<tr><td class="l">Sync ${ERRORS[k.error].toLowerCase()}</td><td>${esc(k.points)}</td><td colspan="2"></td>${k.counts.map((c) => `<td>${c}</td>`).join("")}<td colspan="${n - k.counts.length}"></td><td>${k.score}</td><td></td></tr>`).join("")}
          <tr class="sum"><td class="l">Synchronisation taken off</td><td colspan="${n + 3}"></td><td>-${r.syncDeduction}</td><td></td></tr>` : ""}
        </table></div>`;
    }).join("")}`;
}

export const routineScoringNote = (rules) => `${rules}. Marks in brackets are cancelled; italic marks are the average of the other judges. BM = base mark, given when at least 2 difficulty controllers do not confirm the element. Total = elements − synchronisation + Artistic Impression − penalties, to 4 decimals.`;
