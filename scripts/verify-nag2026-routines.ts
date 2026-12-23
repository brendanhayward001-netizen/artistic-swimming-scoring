// Re-scores every NAG 2026 technical and free routine (Masters excluded) and compares
// every printed value with ISS. Usage: node scripts/verify-nag2026-routines.ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareWithPrinted, rulesForEvent } from "../test/nag2026-routines.ts";
import { scoreRoutineEvent } from "../src/index.ts";

const data = JSON.parse(readFileSync(fileURLToPath(new URL("../testdata/nag2026/routines.json", import.meta.url)), "utf8"));

let checks = 0, fails = 0;
for (const ev of data.events) {
  console.log(`\n${ev.title}  [${ev.source}]`);
  for (const r of scoreRoutineEvent(ev.entries, ev, rulesForEvent(ev))) {
    const values = compareWithPrinted(r);
    const bad = values.filter((v) => v.ours !== v.printed);
    checks += values.length;
    fails += bad.length;
    const place = r.status === "scratched" ? "SCR" : `${r.rank ?? "-"}.`;
    console.log(`  ${bad.length ? "FAIL" : "OK  "} ${place.padStart(3)} ${r.input.name.padEnd(40)} ${r.total.toFixed(4).padStart(9)}  (${values.length} values)`);
    for (const v of bad) console.log(`         ${v.what}: ${v.ours}, ISS printed ${v.printed}`);
  }
}
console.log(`\n${checks - fails}/${checks} values match ISS to 4 decimals.`);
process.exit(fails ? 1 : 0);
