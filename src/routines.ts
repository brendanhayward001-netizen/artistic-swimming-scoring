import { ScoringError, checkMark, trimmedMean } from "./panel.ts";
import { Q, sum } from "./rational.ts";
import type { AcrobaticKind, ArtisticComponent, ElementType, RoutineRuleSet, SyncError } from "./rulesets.ts";

export const ARTISTIC_COMPONENTS: ArtisticComponent[] = ["choreography", "performance", "transitions"];
export const SYNC_ERRORS: SyncError[] = ["small", "obvious", "major"];

/** What an event fixes for every routine in it. */
export interface RoutineEventConfig {
  elementFactors: Partial<Record<ElementType, string>>;
  artisticFactors: Record<ArtisticComponent, string>;
  /** "pair" for duets, "team" for teams; sets the base mark of an acrobatic. */
  acrobatics?: AcrobaticKind;
}

export interface RoutineElement {
  /** As declared on the coach card: "TRE1a", "HYBRID", "ACRO", "ChoHY". */
  code: string;
  /** Declared DD. */
  dd: string;
  /** true = not confirmed by the technical controllers, so the base mark replaces the DD. */
  baseMark?: boolean;
  /** One mark per judge, as decimal strings; null = missing judge. */
  marks: (string | null)[];
}

/** `element` is only the row it is listed against; the points come off the routine total. */
export interface RoutinePenalty { element?: number; points: string; reason?: string }

export interface RoutineEntryInput {
  id?: string;
  /** Swimmer, pair or team name. */
  name: string;
  club?: string;
  draw?: number | null;
  elements?: RoutineElement[];
  artisticImpression?: Record<ArtisticComponent, (string | null)[]>;
  /** Error counts per synchronisation judge. Leave out for solos. */
  syncErrors?: Record<SyncError, number[]>;
  penalties?: RoutinePenalty[];
  /** Scratched entries are listed but not scored or ranked. */
  scratched?: boolean;
  /** false = scored, but takes no place. Default true. */
  ranked?: boolean;
}

export interface MarkedScore {
  marks: Q[];
  /** Judge indexes whose missing mark was filled with the average of the others. */
  filled: number[];
  /** Judge indexes cancelled by the trim rule. */
  cancelled: number[];
  factor: Q;
  /** Exact score. */
  score: Q;
}

export interface ElementResult extends MarkedScore {
  code: string;
  type: ElementType;
  declaredDd: Q;
  /** DD used for the score: the declared DD or the base mark. */
  awardedDd: Q;
}

export interface RoutineScore {
  elements: ElementResult[];
  /** Sum of the exact element scores, before synchronisation deductions. */
  elementsTotal: Q;
  declaredDd: Q;
  awardedDd: Q;
  artistic: Record<ArtisticComponent, MarkedScore>;
  artisticTotal: Q;
  /** null for routines without synchronisation judges. */
  sync: Record<SyncError, Q> | null;
  /** Points actually taken off, after the cap at the elements score. */
  syncDeduction: Q;
  penaltyTotal: Q;
  /** Exact total (before display rounding). */
  totalExact: Q;
}

export interface RoutineEntryResult {
  input: RoutineEntryInput;
  /** null when scratched. */
  score: RoutineScore | null;
  /** Total rounded per rule set; 0 when scratched. */
  total: Q;
  /** null when scratched or not ranked. */
  rank: number | null;
  status: "ranked" | "unranked" | "scratched";
}

export function elementType(code: string): ElementType {
  if (/^TRE\d/.test(code)) return "TRE";
  if (code === "HYBRID" || code === "ACRO" || code === "ChoHY") return code;
  throw new ScoringError(`unknown element "${code}"`);
}

/** Replace missing marks with the average of the judges present, rounded to the mark step. */
export function fillMissingMarks(marks: (string | null)[], rules: RoutineRuleSet): { marks: Q[]; filled: number[] } {
  const present = marks.filter((m) => m !== null).map(Q.parse);
  const filled = marks.flatMap((m, i) => (m === null ? [i] : []));
  if (filled.length === 0) return { marks: present, filled };
  if (!rules.fillMissingMark) throw new ScoringError(`${filled.length} mark(s) missing`);
  if (present.length === 0) throw new ScoringError("no marks entered");
  for (const m of present) checkMark(m, rules);
  const step = Q.parse(rules.marks.step);
  const average = sum(present).div(Q.int(present.length)).div(step).round(0, rules.rounding).mul(step);
  return { marks: marks.map((m) => (m === null ? average : Q.parse(m))), filled };
}

/** Trimmed average x multiplier x factor for one row of marks. */
function scoreMarks(raw: (string | null)[], factor: Q, multiplier: Q, rules: RoutineRuleSet): MarkedScore {
  const { marks, filled } = fillMissingMarks(raw, rules);
  const { mean, cancelled } = trimmedMean(marks, rules);
  return { marks, filled, cancelled, factor, score: mean.mul(multiplier).mul(factor) };
}

/** DD an unconfirmed element of this type gets in this event. */
export function baseMarkFor(type: ElementType, event: RoutineEventConfig, rules: RoutineRuleSet): Q {
  if (type !== "ACRO") return Q.parse(rules.baseMarks[type]);
  if (!event.acrobatics) throw new ScoringError("this event does not say whether its acrobatics are pair or team");
  return Q.parse(rules.baseMarks.ACRO[event.acrobatics]);
}

export function scoreElement(el: RoutineElement, event: RoutineEventConfig, rules: RoutineRuleSet): ElementResult {
  const type = elementType(el.code);
  const factor = event.elementFactors[type];
  if (factor === undefined) throw new ScoringError(`this event has no factor for ${type} elements`);
  const declaredDd = Q.parse(el.dd);
  const awardedDd = el.baseMark ? baseMarkFor(type, event, rules) : declaredDd;
  return { code: el.code, type, declaredDd, awardedDd, ...scoreMarks(el.marks, Q.parse(factor), awardedDd, rules) };
}

export function scoreArtisticComponent(c: ArtisticComponent, marks: (string | null)[], event: RoutineEventConfig, rules: RoutineRuleSet): MarkedScore {
  return scoreMarks(marks, Q.parse(event.artisticFactors[c]), Q.parse(rules.artisticScale), rules);
}

function scoreSync(errors: Record<SyncError, number[]>, rules: RoutineRuleSet): Record<SyncError, Q> {
  const score = (kind: SyncError): Q => {
    const counts = errors[kind];
    if (counts.length !== rules.sync.judges) {
      throw new ScoringError(`expected ${kind} error counts from ${rules.sync.judges} synchronisation judges, got ${counts.length}`);
    }
    if (counts.some((c) => !Number.isInteger(c) || c < 0)) throw new ScoringError(`${kind} error counts must be whole numbers`);
    return sum(counts.map(Q.int)).div(Q.int(counts.length)).mul(Q.parse(rules.sync.deductions[kind]));
  };
  return { small: score("small"), obvious: score("obvious"), major: score("major") };
}

export function scoreRoutine(entry: RoutineEntryInput, event: RoutineEventConfig, rules: RoutineRuleSet): RoutineScore {
  const ai = entry.artisticImpression;
  if (!entry.elements?.length || !ai) throw new ScoringError(`${entry.name}: elements and artistic impression marks are required`);

  const elements = entry.elements.map((el) => scoreElement(el, event, rules));
  const elementsTotal = sum(elements.map((e) => e.score));

  const component = (c: ArtisticComponent) => scoreArtisticComponent(c, ai[c], event, rules);
  const artistic = {
    choreography: component("choreography"),
    performance: component("performance"),
    transitions: component("transitions"),
  };
  const artisticTotal = sum(ARTISTIC_COMPONENTS.map((c) => artistic[c].score));

  const sync = entry.syncErrors ? scoreSync(entry.syncErrors, rules) : null;
  let syncDeduction = sync ? sum(SYNC_ERRORS.map((k) => sync[k])) : Q.int(0);
  if (rules.sync.cappedAtElements && syncDeduction.cmp(elementsTotal) > 0) syncDeduction = elementsTotal;

  const penaltyTotal = sum((entry.penalties ?? []).map((p) => Q.parse(p.points)));
  let totalExact = elementsTotal.sub(syncDeduction).add(artisticTotal).sub(penaltyTotal);
  if (rules.floorTotalAtZero && totalExact.cmp(Q.int(0)) < 0) totalExact = Q.int(0);

  return {
    elements,
    elementsTotal,
    declaredDd: sum(elements.map((e) => e.declaredDd)),
    awardedDd: sum(elements.map((e) => e.awardedDd)),
    artistic,
    artisticTotal,
    sync,
    syncDeduction,
    penaltyTotal,
    totalExact,
  };
}

/** Higher is better for every key; keys are compared as printed (rounded). */
function rankingKeys(s: RoutineScore, rules: RoutineRuleSet): Q[] {
  const tieBreak = {
    elements: s.elementsTotal.sub(s.syncDeduction),
    choreography: s.artistic.choreography.score,
    difficulty: s.awardedDd,
  };
  return [s.totalExact, ...rules.tieBreaks.map((k) => tieBreak[k])].map((q) => q.round(rules.totalPlaces, rules.rounding));
}

/**
 * Score and rank a whole routine event. Order of the list: ranked entries by
 * place, then unranked entries by total, then scratched entries.
 */
export function scoreRoutineEvent(entries: RoutineEntryInput[], event: RoutineEventConfig, rules: RoutineRuleSet): RoutineEntryResult[] {
  const scored = entries.map((input) => {
    if (input.scratched) {
      const result: RoutineEntryResult = { input, score: null, total: Q.int(0), rank: null, status: "scratched" };
      return { result, keys: [] as Q[] };
    }
    const score = scoreRoutine(input, event, rules);
    const keys = rankingKeys(score, rules);
    const result: RoutineEntryResult = { input, score, total: keys[0], rank: null, status: input.ranked === false ? "unranked" : "ranked" };
    return { result, keys };
  });
  type Scored = (typeof scored)[number];
  const compare = (a: Scored, b: Scored): number => {
    for (let i = 0; i < a.keys.length; i++) {
      const c = b.keys[i].cmp(a.keys[i]);
      if (c !== 0) return c;
    }
    return 0;
  };
  const withStatus = (status: RoutineEntryResult["status"]) => scored.filter((s) => s.result.status === status);
  const ranked = withStatus("ranked").sort(compare);
  ranked.forEach((s, i) => {
    s.result.rank = i > 0 && compare(ranked[i - 1], s) === 0 ? ranked[i - 1].result.rank : i + 1;
  });
  return [...ranked, ...withStatus("unranked").sort(compare), ...withStatus("scratched")].map((s) => s.result);
}
