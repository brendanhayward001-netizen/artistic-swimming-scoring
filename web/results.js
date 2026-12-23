// Printable results sheet for one published version. Every sheet carries its
// version number and publish time, and lists the corrections since the last version.
import { $, esc, api, fmtTime } from "/common.js";
import { routineScoringNote, routineSheet } from "/results-routine.js";

const q = new URLSearchParams(location.search);
const app = $("#app");

(async () => {
  let s;
  try { s = await api(`/api/public/sheet?event=${encodeURIComponent(q.get("event") ?? "")}${q.get("v") ? `&v=${encodeURIComponent(q.get("v"))}` : ""}`); }
  catch (e) { app.innerHTML = `<div class="sheet"><p class="error">${esc(e.message)}</p><a href="/live">All results</a></div>`; return; }
  const ev = s.event;
  document.title = `${ev.title} v${s.version}`;
  const routine = ev.kind === "routine";
  const nSeats = ev.entries.find((e) => e.figures.length)?.figures[0].marks.length ?? ev.judges.length;
  const ranked = ev.entries.filter((e) => e.status !== "scratched");
  const scratched = ev.entries.filter((e) => e.status === "scratched");
  const stamp = `Version ${s.version} · published ${fmtTime(s.publishedAt)}`;

  if (routine) {
    // Routine sheets are long: portrait, with the event, version and page number on every page.
    const style = document.createElement("style");
    const text = JSON.stringify(`${ev.title} · ${stamp} · page `).replace(/</g, "\\3c ");
    style.textContent = `@page { size: A4 portrait; margin: 10mm 10mm 14mm; @bottom-center { content: ${text} counter(page) " of " counter(pages); font: 9px system-ui, sans-serif; color: #5d6b7a; } } @media print { .pagefoot { display: none !important; } }`;
    document.head.append(style);
  }

  const rows = routine ? "" : ranked.map((e) => e.figures.map((f, fi) => `
    <tr class="${fi === 0 ? "first" : ""}">
      ${fi === 0 ? `<td rowspan="${e.figures.length}" class="tot">${e.status === "ranked" ? e.rank : "NR"}</td>
        <td rowspan="${e.figures.length}">${e.draw ?? ""}</td>
        <td rowspan="${e.figures.length}" class="l"><strong>${esc(e.name)}</strong><br><span class="muted">${esc(e.club)}</span>${e.status === "unranked" && e.rankedNote ? `<br><em class="small">Not ranked: ${esc(e.rankedNote)}</em>` : ""}</td>` : ""}
      <td class="l">${fi + 1}. ${esc(ev.figures[fi].name)}</td><td>${esc(ev.figures[fi].dd)}</td>
      ${f.marks.map((m, si) => `<td class="${f.cancelled.includes(si) ? "cx" : ""}">${f.cancelled.includes(si) ? `(${m})` : m}</td>`).join("")}
      <td>${f.score}</td>
      <td>${e.penalties.filter((p) => p.figure === fi).map((p) => `-${p.points}`).join(" ")}</td>
      ${fi === 0 ? `<td rowspan="${e.figures.length}" class="tot">${e.total}</td>` : ""}
    </tr>`).join("")).join("");

  app.innerHTML = `
  <div class="noprint"><button class="primary" onclick="print()">Print</button><a href="/live"><button>All results</button></a>
    ${s.version > 1 ? `<a href="?event=${encodeURIComponent(ev.id)}&v=${s.version - 1}"><button>Previous version</button></a>` : ""}</div>
  <div class="sheet">
    <header>
      <div><h1>${esc(s.competition.name)}</h1><h2>${esc(ev.title)} · Results</h2><div class="small muted">${esc(s.competition.venue)}</div></div>
      <div class="ver"><strong>Version ${s.version}</strong><br>Published ${fmtTime(s.publishedAt)}<br>by ${esc(s.publishedBy)}${s.version > 1 ? `<br>Replaces version ${s.version - 1}` : ""}</div>
    </header>
    ${s.version !== s.latestVersion ? `<div class="banner">Out of date: version ${s.latestVersion} has been published since.</div>` : ""}
    ${s.note ? `<p><strong>Note:</strong> ${esc(s.note)}</p>` : ""}
    ${routine ? routineSheet(ev) : `<table>
      <thead><tr><th>Rank</th><th>Draw</th><th class="l">Swimmer / Club</th><th class="l">Figure</th><th>DD</th>
        ${Array.from({ length: nSeats }, (_, i) => `<th>J${i + 1}</th>`).join("")}<th>Score</th><th>Pen</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`}
    ${scratched.length ? `<p><strong>Scratched:</strong> ${scratched.map((e) => `${esc(e.name)} (${esc(e.club)})`).join("; ")}</p>` : ""}
    ${s.changes.length ? `<div class="changes"><strong>Changes since version ${s.version - 1}</strong>
      ${s.changes.map((c) => `<div>${fmtTime(c.at)} · ${esc(c.who)}: ${esc(c.detail)}${c.reason ? ` · <em>Why: ${esc(c.reason)}</em>` : ""}</div>`).join("")}</div>` : ""}
    <footer>
      ${routine ? "" : `<div><strong>Judges</strong><br>${ev.judges.map((j, i) => `J${i + 1} ${esc(j)}`).join("<br>")}</div>`}
      <div><strong>Scoring</strong><br>${routine ? esc(routineScoringNote(s.rules)) : `${esc(s.rules)}. Marks in brackets are cancelled. Total = sum(score × DD) / sum(DD) × 10 − penalties, to 4 decimals.`}${ranked.some((e) => e.status === "unranked") ? " NR = scored but not ranked." : ""}</div>
    </footer>
    <div class="pagefoot"><span>${esc(ev.title)}</span><span>${stamp}</span></div>
  </div>`;
})();
