// Re-scores every NAG 2026 figures sheet and compares each figure score and
// overall total with what ISS printed. Usage: node scripts/verify-nag2026-figures.ts [ruleOverrides.json]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RULE_SETS, scoreEvent, Q } from "../src/index.ts";

const dataPath = fileURLToPath(new URL("../testdata/nag2026/figures.json", import.meta.url));
const data = JSON.parse(readFileSync(dataPath, "utf8"));
const overrides = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : {};

let checks = 0, fails = 0;
for (const ev of data.events) {
  const rules = { ...RULE_SETS[ev.ruleSet], ...overrides };
  console.log(`\n${ev.title}  [sheets ${ev.sheet.join(", ")}; rules ${rules.id}]`);
  const results = scoreEvent(ev.entries, ev.figures, rules);
  for (const r of results) {
    const p = r.input.printed;
    const figs = r.figures.map((f, i) => {
      const mine = f.score.toFixed(4); checks++;
      const ok = mine === p.figureScores[i]; if (!ok) fails++;
      return ok ? mine : `${mine}≠${p.figureScores[i]}`;
    });
    const total = r.total.toFixed(4); checks++;
    const tok = total === p.total; if (!tok) fails++;
    const printedRank = r.input.rank;
    let rankNote = "";
    if (r.input.ranked === false) { checks++; if (r.rank !== null) { fails++; rankNote = ` RANK ${r.rank} (should be unranked)`; } }
    else if (printedRank != null) { checks++; if (printedRank !== r.rank) { fails++; rankNote = ` RANK ${r.rank}≠${printedRank}`; } }
    const pen = r.penaltyTotal.isZero() ? "" : `  pen -${r.penaltyTotal.toFixed(1)}`;
    console.log(`  ${tok && !rankNote ? "OK  " : "FAIL"} ${r.rank == null ? " -" : String(r.rank).padStart(2)}. ${r.input.name.padEnd(22)} ${figs.join("  ")}${pen}  total ${tok ? total : `${total} (ISS ${p.total})`}${rankNote}`);
  }
}
console.log(`\n${checks - fails}/${checks} values match ISS to 4 decimals.`);
process.exit(fails ? 1 : 0);
