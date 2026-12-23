import { Q, sum } from "./rational.ts";

/** Allowed judge marks and the cancel rule, shared by figures and routines. */
export interface PanelRules {
  /** Number of judges on the panel. */
  judges: number;
  /** Lowest and highest allowed judge mark, and the mark step (e.g. 0.1 or 0.25). */
  marks: { min: string; max: string; step: string };
  /** How many of the highest and lowest marks to cancel before averaging. */
  trim: { highest: number; lowest: number };
}

export class ScoringError extends Error {}

export function checkMark(m: Q, rules: PanelRules): void {
  const { min, max, step } = rules.marks;
  if (m.cmp(Q.parse(min)) < 0 || m.cmp(Q.parse(max)) > 0) throw new ScoringError(`mark ${m.toFixed(2)} outside ${min}-${max}`);
  if (m.div(Q.parse(step)).d !== 1n) throw new ScoringError(`mark ${m.toFixed(2)} is not a multiple of ${step}`);
}

/** Exact trimmed mean of one panel's marks, and which judges were cancelled. */
export function trimmedMean(marks: Q[], rules: PanelRules): { mean: Q; cancelled: number[] } {
  if (marks.length !== rules.judges) {
    throw new ScoringError(`expected ${rules.judges} marks, got ${marks.length}`);
  }
  for (const m of marks) checkMark(m, rules);
  // Sort judge indexes by mark; ties keep judge order, which only affects which
  // judge is flagged as cancelled, never the score.
  const order = marks.map((m, i) => i).sort((a, b) => marks[a].cmp(marks[b]) || a - b);
  const cancelled = [
    ...order.slice(0, rules.trim.lowest),
    ...order.slice(order.length - rules.trim.highest),
  ].sort((a, b) => a - b);
  const kept = order.slice(rules.trim.lowest, order.length - rules.trim.highest).map((i) => marks[i]);
  return { mean: sum(kept).div(Q.int(kept.length)), cancelled };
}
