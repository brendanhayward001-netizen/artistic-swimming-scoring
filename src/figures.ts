import { Q, sum } from "./rational.ts";
import type { FiguresRuleSet } from "./rulesets.ts";

export interface FigureDef { name: string; dd: string }

export interface Penalty { figure?: number; points: string; reason?: string }

export interface FiguresEntryInput {
  id?: string;
  name: string;
  club?: string;
  draw?: number | null;
  /** marks[figureIndex][judgeIndex], as decimal strings ("4.7"). */
  marks: string[][];
  penalties?: Penalty[];
  /** Scratched entries are listed but not scored or ranked. */
  scratched?: boolean;
  /**
   * false = swims and is scored, but takes no place and earns no club points
   * (e.g. Matida in NAG 2026 12 & Under figures). Ranked swimmers below are not
   * pushed down by them. Default true.
   */
  ranked?: boolean;
}

export interface FigureResult {
  name: string;
  dd: Q;
  marks: Q[];
  /** Judge indexes cancelled by the trim rule. */
  cancelled: number[];
  /** Trimmed average, after any rule-set rounding. */
  score: Q;
  /** score x DD. */
  weighted: Q;
}

export interface FiguresEntryResult {
  input: FiguresEntryInput;
  figures: FigureResult[];
  penaltyTotal: Q;
  /** Exact total (before display rounding). */
  totalExact: Q;
  /** Total rounded per rule set. */
  total: Q;
  /** null when scratched or not ranked. */
  rank: number | null;
  /** "ranked" | "unranked" (scored, no place) | "scratched" (not scored). */
  status: "ranked" | "unranked" | "scratched";
}

export class ScoringError extends Error {}

/** Trimmed mean of one figure's marks. Returns the score and which judges were cancelled. */
export function scoreFigure(marks: Q[], rules: FiguresRuleSet): { score: Q; cancelled: number[] } {
  if (marks.length !== rules.judges) {
    throw new ScoringError(`expected ${rules.judges} marks, got ${marks.length}`);
  }
  const min = Q.parse(rules.marks.min), max = Q.parse(rules.marks.max), step = Q.parse(rules.marks.step);
  for (const m of marks) {
    if (m.cmp(min) < 0 || m.cmp(max) > 0) throw new ScoringError(`mark ${m.toFixed(1)} outside ${rules.marks.min}-${rules.marks.max}`);
    if (m.div(step).d !== 1n) throw new ScoringError(`mark ${m.toFixed(2)} is not a multiple of ${rules.marks.step}`);
  }
  // Sort judge indexes by mark; ties keep judge order, which only affects which
  // judge is flagged as cancelled, never the score.
  const order = marks.map((m, i) => i).sort((a, b) => marks[a].cmp(marks[b]) || a - b);
  const cancelled = [
    ...order.slice(0, rules.trim.lowest),
    ...order.slice(order.length - rules.trim.highest),
  ].sort((a, b) => a - b);
  const kept = order.slice(rules.trim.lowest, order.length - rules.trim.highest).map((i) => marks[i]);
  let score = sum(kept).div(Q.int(kept.length));
  if (rules.figureScorePlaces !== null) score = score.round(rules.figureScorePlaces, rules.rounding);
  return { score, cancelled };
}

export function scoreEntry(entry: FiguresEntryInput, figures: FigureDef[], rules: FiguresRuleSet): Omit<FiguresEntryResult, "rank" | "status"> {
  if (entry.marks.length !== figures.length) {
    throw new ScoringError(`${entry.name}: expected ${figures.length} figures, got ${entry.marks.length}`);
  }
  const ddTotal = sum(figures.map((f) => Q.parse(f.dd)));
  const results: FigureResult[] = figures.map((f, i) => {
    const marks = entry.marks[i].map(Q.parse);
    const { score, cancelled } = scoreFigure(marks, rules);
    const dd = Q.parse(f.dd);
    return { name: f.name, dd, marks, cancelled, score, weighted: score.mul(dd) };
  });
  const penaltyTotal = sum((entry.penalties ?? []).map((p) => Q.parse(p.points)));
  let totalExact = sum(results.map((r) => r.weighted)).div(ddTotal).mul(Q.parse(rules.totalScale)).sub(penaltyTotal);
  if (rules.floorTotalAtZero && totalExact.cmp(Q.int(0)) < 0) totalExact = Q.int(0);
  return {
    input: entry,
    figures: results,
    penaltyTotal,
    totalExact,
    total: totalExact.round(rules.totalPlaces, rules.rounding),
  };
}

/**
 * Score and rank a whole figures event. Ranking is on the rounded total, highest
 * first; equal totals share a rank (tie-break rule still to be confirmed).
 * Order of the list: ranked swimmers by place, then unranked swimmers by total
 * (scored but no place, as ISS prints them), then scratched entries.
 */
export function scoreEvent(entries: FiguresEntryInput[], figures: FigureDef[], rules: FiguresRuleSet): FiguresEntryResult[] {
  const scored: FiguresEntryResult[] = entries.map((e) =>
    e.scratched
      ? { input: e, figures: [], penaltyTotal: Q.int(0), totalExact: Q.int(0), total: Q.int(0), rank: null, status: "scratched" }
      : { ...scoreEntry(e, figures, rules), rank: null, status: e.ranked === false ? "unranked" : "ranked" },
  );
  const byTotal = (a: FiguresEntryResult, b: FiguresEntryResult) => b.total.cmp(a.total);
  const ranked = scored.filter((r) => r.status === "ranked").sort(byTotal);
  ranked.forEach((r, i) => {
    r.rank = i > 0 && ranked[i - 1].total.eq(r.total) ? ranked[i - 1].rank : i + 1;
  });
  return [
    ...ranked,
    ...scored.filter((r) => r.status === "unranked").sort(byTotal),
    ...scored.filter((r) => r.status === "scratched"),
  ];
}
