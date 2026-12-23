// Shared by the routines regression test and scripts/verify-nag2026-routines.ts.
import { ARTISTIC_COMPONENTS, ROUTINE_RULE_SETS, SYNC_ERRORS } from "../src/index.ts";
import type { RoutineEntryResult, RoutineRuleSet } from "../src/index.ts";

/** Two NAG sheets carry marks that are not quarter points, so they relax the mark step. */
export function rulesForEvent(ev: { ruleSet: string; markStep?: string }): RoutineRuleSet {
  const rules = ROUTINE_RULE_SETS[ev.ruleSet];
  return ev.markStep ? { ...rules, marks: { ...rules.marks, step: ev.markStep } } : rules;
}

/** Every value ISS printed for one entry, next to ours. */
export function compareWithPrinted(r: RoutineEntryResult): { what: string; ours: string; printed: string }[] {
  const input = r.input as RoutineEntryResult["input"] & { rank: number | null; printed: any };
  const p = input.printed;
  const out = [
    { what: "rank", ours: String(r.rank), printed: String(input.rank) },
    { what: "total", ours: r.total.toFixed(4), printed: p.total },
  ];
  const s = r.score;
  if (!s) return out;
  s.elements.forEach((e, i) => out.push({ what: `element ${i + 1} ${e.code}`, ours: e.score.toFixed(4), printed: p.elementScores[i] }));
  out.push(
    { what: "elements total", ours: s.elementsTotal.toFixed(4), printed: p.elementsTotal },
    { what: "declared DD", ours: s.declaredDd.toFixed(3), printed: p.declaredDd },
    { what: "awarded DD", ours: s.awardedDd.toFixed(3), printed: p.awardedDd },
  );
  for (const c of ARTISTIC_COMPONENTS) out.push({ what: c, ours: s.artistic[c].score.toFixed(4), printed: p.artisticScores[c] });
  out.push({ what: "artistic total", ours: s.artisticTotal.toFixed(4), printed: p.artisticTotal });
  if (s.sync) {
    for (const k of SYNC_ERRORS) out.push({ what: `sync ${k}`, ours: s.sync[k].toFixed(4), printed: p.syncScores[k] });
    out.push({ what: "sync deduction", ours: s.syncDeduction.toFixed(4), printed: p.syncDeduction });
  }
  return out;
}
