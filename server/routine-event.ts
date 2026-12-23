// Routine events: who sits on which panel, what each seat sends, and the scored view.
// Pure functions over the event and its marks; store.ts does the saving and logging.
//
// Every seat fills in one card per routine and sends it whole:
//   E (elements)      one mark per element
//   A (artistic)      choreography, performance, transitions
//   S (sync)          number of small, obvious and major errors
//   D (difficulty)    per element: "confirmed" or "base", each controller on their own
// Each value is stored on its own ("E0", "A2", "S1", "D3"), so the recorder can correct one.

import { ARTISTIC_COMPONENTS, Q, ROUTINE_RULE_SETS, SYNC_ERRORS, baseMarkFor, elementType, scoreArtisticComponent, scoreElement, scoreRoutineEvent } from "../src/index.ts";
import type { ArtisticComponent, MarkedScore, RoutineElement, RoutineEntryInput, RoutineEventConfig, RoutineRuleSet, RoutineScore, SyncError } from "../src/index.ts";
import { StoreError } from "./errors.ts";
import type { Entry, EntryView, MarkRec, PublishedVersion } from "./store.ts";

export type Panel = "E" | "A" | "S" | "D";
export const PANELS: Record<Panel, string> = { E: "Elements", A: "Artistic Impression", S: "Synchronisation", D: "Difficulty" };

/** Stored in place of a mark when a judge is missing: use the average of the other judges. */
export const AVERAGE = "AVG";

/** Stored for a difficulty controller who gave no decision (recorder only, or an empty seat). */
export const ABSENT = "absent";

export interface RoutineEntry extends Entry {
  /** The coach card: declared elements in order. */
  elements: { code: string; dd: string }[];
}

export interface RoutineEvent extends RoutineEventConfig {
  kind: "routine";
  id: string;
  title: string;
  ruleSet: string;
  novice: boolean;
  /**
   * Names by seat; "" = nobody in that seat, so its marks are the average of the others.
   * No S panel for solos.
   */
  panels: Record<Panel, string[]>;
  entries: RoutineEntry[];
  versions: PublishedVersion[];
}

export type Decision = "confirmed" | "base";
export interface RoutineRowView { marks: (string | null)[]; filled: number[]; cancelled: number[]; factor: string; score: string | null }
export interface RoutineView {
  elements: (RoutineRowView & {
    code: string; dd: string;
    /** Each difficulty controller's own decision, by seat. */
    votes: (string | null)[];
    /** "base" when enough controllers said so; null until every controller has sent. */
    decision: Decision | null; awardedDd: string | null })[];
  artistic: (RoutineRowView & { component: ArtisticComponent })[];
  sync: { error: SyncError; points: string; counts: (string | null)[]; score: string | null }[] | null;
  /** All null until every card is in. */
  elementsTotal: string | null;
  declaredDd: string;
  awardedDd: string | null;
  artisticTotal: string | null;
  syncDeduction: string | null;
  /** Cards still to come, e.g. { panel: "E", seat: 3 }. */
  waiting: { panel: Panel; seat: number }[];
}

export function routineRules(ev: RoutineEvent): RoutineRuleSet {
  const r = ROUTINE_RULE_SETS[ev.ruleSet];
  if (!r) throw new StoreError(`unknown rule set ${ev.ruleSet}`);
  return r;
}

export const routineSlotKey = (eventId: string, entryId: string, slot: string, seat: number) => `${eventId}|${entryId}|${slot}|${seat}`;

/** Seats whose card is needed for each routine. */
export function cardSeats(ev: RoutineEvent): { panel: Panel; seat: number }[] {
  return (Object.keys(PANELS) as Panel[]).flatMap((panel) => ev.panels[panel].map((_, i) => ({ panel, seat: i + 1 })));
}

export function isVacant(ev: RoutineEvent, panel: Panel, seat: number) {
  return panel !== "S" && !ev.panels[panel][seat - 1];
}

/** How many values a card of this panel holds for this entry. */
export function cardSize(panel: Panel, en: RoutineEntry): number {
  return panel === "E" || panel === "D" ? en.elements.length : 3;
}

export function parseSlot(slot: string, en: RoutineEntry): { panel: Panel; index: number } {
  const m = /^([EASD])(\d+)$/.exec(String(slot));
  if (!m || Number(m[2]) >= cardSize(m[1] as Panel, en)) throw new StoreError("no such mark on this routine");
  return { panel: m[1] as Panel, index: Number(m[2]) };
}

export function slotLabel(panel: Panel, index: number, en: RoutineEntry): string {
  if (panel === "E" || panel === "D") return `element ${index + 1} (${en.elements[index].code})`;
  return panel === "A" ? ARTISTIC_COMPONENTS[index] : `${SYNC_ERRORS[index]} errors`;
}

export const showValue = (v: string | null | undefined) =>
  v == null ? "no mark" : v === AVERAGE ? "average of the other judges" : v === "base" ? "base mark" : v === ABSENT ? "no decision" : v;

export const seatLabel = (panel: Panel, seat: number) => `${PANELS[panel]} ${panel === "D" ? "" : "J"}${seat}`;

/** Check one value and return it as stored. Only the recorder may use AVG or "absent". */
export function checkValue(ev: RoutineEvent, panel: Panel, raw: unknown, by: "tablet" | "recorder"): string {
  const value = String(raw ?? "").trim();
  if (panel === "D") {
    if (value === "confirmed" || value === "base") return value;
    if (value === ABSENT && by === "recorder") return ABSENT;
    throw new StoreError("each element must be confirmed or given the base mark");
  }
  if (panel === "S") {
    if (!/^\d{1,3}$/.test(value)) throw new StoreError("error counts must be whole numbers");
    return String(Number(value));
  }
  const rules = routineRules(ev);
  if (by === "recorder" && value.toUpperCase() === AVERAGE && rules.fillMissingMark) return AVERAGE;
  let q: Q;
  try { q = Q.parse(value); } catch { throw new StoreError(`"${value}" is not a mark`); }
  if (q.cmp(Q.parse(rules.marks.min)) < 0 || q.cmp(Q.parse(rules.marks.max)) > 0) throw new StoreError(`mark must be ${rules.marks.min} to ${rules.marks.max}`);
  if (q.div(Q.parse(rules.marks.step)).d !== 1n) throw new StoreError(`mark must be in steps of ${rules.marks.step}`);
  return q.toFixed(2);
}

/** Problems with an event's setup, checked when a finished event is loaded. */
export function checkRoutineEvent(ev: RoutineEvent) {
  checkRoutineShape(ev);
  if (ev.panels.S.some((n) => !n)) throw new StoreError(`${ev.title}: synchronisation needs ${ev.panels.S.length} named judges`);
  const votes = routineRules(ev).baseMarkVotes;
  if (ev.panels.D.filter(Boolean).length < votes) throw new StoreError(`${ev.title}: difficulty needs at least ${votes} named controllers`);
}

/** What must hold even while an event is still being set up, or it can't be scored. */
export function checkRoutineShape(ev: RoutineEvent) {
  const rules = routineRules(ev);
  const fail = (m: string): never => { throw new StoreError(`${ev.title}: ${m}`); };
  for (const p of ["E", "A"] as const) if (ev.panels[p].length !== rules.judges) fail(`the ${PANELS[p]} panel needs ${rules.judges} seats`);
  if (ev.panels.S.length && ev.panels.S.length !== rules.sync.judges) fail(`synchronisation needs ${rules.sync.judges} judges`);
  for (const en of ev.entries) for (const el of en.elements) {
    if (ev.elementFactors[elementType(el.code)] === undefined) fail(`no factor for ${el.code}`);
    if (elementType(el.code) === "ACRO" && !ev.acrobatics) fail("say whether acrobatics are pair or team");
  }
}

type Marks = Record<string, MarkRec>;

function rowsOf(ev: RoutineEvent, en: RoutineEntry, marks: Marks) {
  const value = (slot: string, panel: Panel, seat: number) =>
    marks[routineSlotKey(ev.id, en.id, slot, seat)]?.value ?? (isVacant(ev, panel, seat) ? (panel === "D" ? ABSENT : AVERAGE) : null);
  const row = (panel: Panel, i: number) => ev.panels[panel].map((_, s) => value(`${panel}${i}`, panel, s + 1));
  return {
    E: en.elements.map((_, i) => row("E", i)),
    A: ARTISTIC_COMPONENTS.map((_, i) => row("A", i)),
    S: ev.panels.S.length ? SYNC_ERRORS.map((_, i) => row("S", i)) : null,
    D: en.elements.map((_, i) => row("D", i)),
  };
}
type Rows = ReturnType<typeof rowsOf>;

const forEngine = (row: (string | null)[]) => row.map((m) => (m === AVERAGE ? null : m));
/** A row scores once every seat has a mark or an average, and at least one real mark. */
const rowReady = (row: (string | null)[]) => row.every((m) => m !== null) && row.some((m) => m !== AVERAGE);

/** The base mark needs enough controllers behind it; otherwise the element stands. */
function decide(votes: (string | null)[], rules: RoutineRuleSet): Decision | null {
  if (votes.includes(null)) return null;
  return votes.filter((v) => v === "base").length >= rules.baseMarkVotes ? "base" : "confirmed";
}

function engineElement(el: { code: string; dd: string }, marks: (string | null)[], decision: Decision): RoutineElement {
  return { ...el, marks: forEngine(marks), baseMark: decision === "base" };
}

export function viewRoutineEntries(ev: RoutineEvent, marks: Marks): { entries: EntryView[]; missingMarks: number; problems: string[] } {
  const rules = routineRules(ev);
  const seats = cardSeats(ev);
  const complete: RoutineEntryInput[] = [];
  const views = new Map<string, EntryView>();
  const problems: string[] = [];
  let missingMarks = 0;

  for (const en of ev.entries) {
    const rows = rowsOf(ev, en, marks);
    const valuesOf = (panel: Panel, seat: number) => (rows[panel] ?? []).map((r) => r[seat - 1]);
    const all = seats.map((s) => ({ ...s, missing: valuesOf(s.panel, s.seat).filter((v) => v === null).length }));
    const missing = en.scratched ? 0 : all.reduce((n, s) => n + s.missing, 0);
    missingMarks += missing;
    const allAverage = !en.scratched && [...rows.E, ...rows.A].some((r) => r.every((m) => m === AVERAGE));
    if (allAverage) problems.push(`${en.name}: a row has no real marks to average`);
    if (!en.scratched && !en.elements.length) problems.push(`${en.name}: no coach card (elements) entered`);
    const tooFew = !en.scratched && rows.D.some((r) => r.filter((v) => v !== ABSENT).length < rules.baseMarkVotes);
    if (tooFew) problems.push(`${en.name}: needs decisions from at least ${rules.baseMarkVotes} difficulty controllers`);
    const ready = missing === 0 && !allAverage && !tooFew && (en.scratched || en.elements.length > 0);

    views.set(en.id, {
      id: en.id, name: en.name, club: en.club, draw: en.draw, status: en.scratched ? "scratched" : "incomplete", rank: null, rankedNote: en.rankedNote,
      figures: [], penalties: en.penalties, penaltyTotal: sumPoints(en.penalties), total: null, missing,
      routine: routineView(ev, en, rows, rules, en.scratched ? [] : all.filter((s) => s.missing).map(({ panel, seat }) => ({ panel, seat }))),
    });
    if (!ready) continue;
    complete.push({
      id: en.id, name: en.name, club: en.club, draw: en.draw, scratched: en.scratched, ranked: en.ranked,
      penalties: en.penalties.map((p) => ({ element: p.figure ?? undefined, points: p.points, reason: p.reason })),
      ...(en.scratched ? {} : {
        elements: en.elements.map((el, i) => engineElement(el, rows.E[i], decide(rows.D[i], rules)!)),
        artisticImpression: Object.fromEntries(ARTISTIC_COMPONENTS.map((c, i) => [c, forEngine(rows.A[i])])) as Record<ArtisticComponent, (string | null)[]>,
        ...(rows.S ? { syncErrors: Object.fromEntries(SYNC_ERRORS.map((k, i) => [k, rows.S![i].map(Number)])) as Record<SyncError, number[]> } : {}),
      }),
    });
  }

  if (missingMarks) problems.unshift(`${missingMarks} mark${missingMarks === 1 ? "" : "s"} missing`);
  const scored = scoreRoutineEvent(complete, ev, rules).map((r) => {
    const v = views.get(r.input.id!)!;
    views.delete(v.id);
    if (r.score) addTotals(v.routine!, r.score, rules);
    return { ...v, status: r.status, rank: r.rank, total: r.score ? r.total.toFixed(rules.totalPlaces, rules.rounding) : null };
  });
  // Ranked and unranked first, then routines still being scored, then scratched.
  const waiting = [...views.values()].sort((a, b) => (a.draw ?? 99) - (b.draw ?? 99));
  return {
    entries: [...scored.filter((e) => e.status !== "scratched"), ...waiting, ...scored.filter((e) => e.status === "scratched")],
    missingMarks, problems,
  };
}

function routineView(ev: RoutineEvent, en: RoutineEntry, rows: Rows, rules: RoutineRuleSet, waiting: RoutineView["waiting"]): RoutineView {
  const scoreText = (q: Q) => q.toFixed(rules.totalPlaces, rules.rounding);
  const rowView = (row: (string | null)[], factor: string, s: MarkedScore | null): RoutineRowView => ({
    marks: s ? s.marks.map((m) => m.toFixed(2)) : row,
    filled: row.flatMap((m, i) => (m === AVERAGE ? [i] : [])),
    cancelled: s?.cancelled ?? [], factor, score: s ? scoreText(s.score) : null,
  });
  return {
    elements: en.elements.map((el, i) => {
      const decision = decide(rows.D[i], rules);
      // The marks alone show the cancelled high and low; the score needs the difficulty decision too.
      const s = rowReady(rows.E[i]) ? scoreElement(engineElement(el, rows.E[i], decision ?? "confirmed"), ev, rules) : null;
      const row = rowView(rows.E[i], ev.elementFactors[elementType(el.code)]!, s);
      const awarded = decision === null ? null : decision === "confirmed" ? el.dd : baseMarkFor(elementType(el.code), ev, rules).toFixed(1);
      return { ...row, score: decision === null ? null : row.score, code: el.code, dd: el.dd, votes: rows.D[i], decision, awardedDd: awarded };
    }),
    artistic: ARTISTIC_COMPONENTS.map((c, i) => ({
      component: c, ...rowView(rows.A[i], ev.artisticFactors[c], rowReady(rows.A[i]) ? scoreArtisticComponent(c, forEngine(rows.A[i]), ev, rules) : null),
    })),
    sync: rows.S && SYNC_ERRORS.map((k, i) => ({ error: k, points: rules.sync.deductions[k], counts: rows.S![i], score: null })),
    elementsTotal: null, artisticTotal: null, syncDeduction: null, awardedDd: null,
    declaredDd: en.elements.reduce((a, el) => a.add(Q.parse(el.dd)), Q.int(0)).toFixed(3),
    waiting,
  };
}

function addTotals(v: RoutineView, s: RoutineScore, rules: RoutineRuleSet) {
  const text = (q: Q) => q.toFixed(rules.totalPlaces, rules.rounding);
  v.elementsTotal = text(s.elementsTotal);
  v.artisticTotal = text(s.artisticTotal);
  v.awardedDd = s.awardedDd.toFixed(3);
  if (s.sync && v.sync) {
    for (const row of v.sync) row.score = text(s.sync[row.error]);
    v.syncDeduction = text(s.syncDeduction);
  }
}

const sumPoints = (ps: { points: string }[]) => ps.reduce((a, p) => a.add(Q.parse(p.points)), Q.int(0)).toFixed(1);
