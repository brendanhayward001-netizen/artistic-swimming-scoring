// Competition setup: events, judge panels, swimmers and coach cards.
//
// Every save is checked before anything changes and is written to the audit trail. Once an
// event has marks or a published version, a change also needs a reason, and nothing that
// would move or drop a mark is allowed.

import { createHash, randomUUID } from "node:crypto";
import { ROUTINE_PRESETS, ROUTINE_RULE_SETS, RULE_SETS, applyEligibility, elementType } from "../src/index.ts";
import type { AcrobaticKind, ArtisticComponent, ElementType, FigureDef } from "../src/index.ts";
import { StoreError } from "./errors.ts";
import { PANELS, checkRoutineShape, routineRules } from "./routine-event.ts";
import type { Panel, RoutineEntry, RoutineEvent } from "./routine-event.ts";
import { isRoutine, judgeKey, judgeNames, requireReason } from "./store.ts";
import type { Entry, FiguresEvent, ScoringEvent, Session, Store } from "./store.ts";

const ELEMENT_TYPES: ElementType[] = ["TRE", "HYBRID", "ACRO", "ChoHY"];
const COMPONENTS: ArtisticComponent[] = ["choreography", "performance", "transitions"];
const DIFFICULTY_SEATS = 3;
const MAX_ROWS = 300;

// ---------- reading what was typed ----------

function text(v: unknown, what: string, required = true): string {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  if (required && !s) throw new StoreError(`enter ${what}`);
  if (s.length > 160) throw new StoreError(`${what} is too long`);
  return s;
}

/** A decimal above 0, kept as typed. A comma is accepted, as Excel writes it in South Africa. */
function decimal(v: unknown, what: string, max: number): string {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s) || Number(s) <= 0 || Number(s) > max) throw new StoreError(`${what}: "${String(v ?? "").trim()}" must be a number above 0 and up to ${max}`);
  return s;
}

function list(v: unknown, what: string): any[] {
  if (!Array.isArray(v)) throw new StoreError(`${what} must be a list`);
  if (v.length > MAX_ROWS) throw new StoreError(`too many ${what}`);
  return v;
}

/** "tre 1A", "hyb", "Cho HY" and so on, as the scoring engine spells them. */
export function elementCode(v: unknown): string {
  const s = String(v ?? "").replace(/\s+/g, "").toUpperCase();
  const tre = /^TRE(\d{1,2})([A-Z]?)$/.exec(s);
  if (tre) return `TRE${tre[1]}${tre[2].toLowerCase()}`;
  if (s === "HYBRID" || s === "HYB" || s === "HY") return "HYBRID";
  if (s === "ACRO" || s === "ACROBATIC") return "ACRO";
  if (s === "CHOHY" || s === "CHOHYBRID") return "ChoHY";
  throw new StoreError(`"${String(v ?? "").trim()}" is not an element. Use TRE1a, HYBRID, ACRO or ChoHY`);
}

// ---------- what is already there ----------

const hasPrefix = (o: Record<string, unknown>, prefix: string) => Object.keys(o).some((k) => k.startsWith(prefix));
const hasMarks = (store: Store, prefix: string) => hasPrefix(store.state.marks, prefix) || hasPrefix(store.state.cards, prefix);
/** Judging has begun, or results are out: changes need a reason from here on. */
const started = (store: Store, ev: ScoringEvent) => ev.versions.length > 0 || hasMarks(store, `${ev.id}|`);

const stamp = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex").slice(0, 12);
const detailsOf = (ev: ScoringEvent) => (isRoutine(ev)
  ? { title: ev.title, novice: ev.novice, sync: ev.panels.S.length > 0, acrobatics: ev.acrobatics ?? "", elementFactors: ev.elementFactors, artisticFactors: ev.artisticFactors }
  : { title: ev.title, novice: ev.novice, ruleSet: ev.ruleSet, figures: ev.figures });
const panelOf = (ev: ScoringEvent) => (isRoutine(ev) ? ev.panels : ev.judges);
const entriesOf = (ev: ScoringEvent) => (ev.entries as Entry[]).map((e) => [e.id, e.name, e.club, e.draw]);

/** The screen sends back the stamp of what it was showing, so two people can't overwrite each other. */
function checkStamp(sent: unknown, current: unknown) {
  if (sent !== stamp(current)) throw new StoreError("Someone else changed this since you opened it. Reload the page to see the latest, then make your change again.", 409);
}

const reasonFor = (store: Store, ev: ScoringEvent, raw: unknown) => (started(store, ev) ? requireReason(raw) : String(raw ?? "").trim() || undefined);

/** What still has to be filled in before judging, and things worth knowing. */
export function readiness(ev: ScoringEvent): { todo: string[]; notes: string[] } {
  const todo: string[] = [], notes: string[] = [];
  const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  if (isRoutine(ev)) {
    for (const p of ["E", "A"] as const) {
      const empty = ev.panels[p].flatMap((n, i) => (n ? [] : [`J${i + 1}`]));
      if (empty.length === ev.panels[p].length) todo.push(`No ${PANELS[p]} judges`);
      else if (empty.length) notes.push(`${PANELS[p]} ${empty.join(", ")} empty: the average of the other judges is used`);
    }
    if (ev.panels.S.some((n) => !n)) todo.push(`${s(ev.panels.S.filter((n) => !n).length, "Synchronisation judge")} missing`);
    const controllers = ev.panels.D.filter(Boolean).length, votes = routineRules(ev).baseMarkVotes;
    if (controllers < votes) todo.push(`At least ${votes} difficulty controllers needed`);
    else if (controllers < ev.panels.D.length) notes.push(`${s(ev.panels.D.length - controllers, "difficulty seat")} empty: a base mark still needs ${votes} controllers to agree`);
    if (ev.elementFactors.ACRO !== undefined && !ev.acrobatics) todo.push("Say whether acrobatics are pair or team");
  } else {
    const empty = ev.judges.flatMap((n, i) => (n ? [] : [`J${i + 1}`]));
    if (empty.length) todo.push(`No judge for ${empty.join(", ")}`);
  }
  const names = judgeNames(ev).map(judgeKey);
  for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) notes.push(`${judgeNames(ev).find((x) => judgeKey(x) === n)} has more than one seat`);

  const swimming = (ev.entries as Entry[]).filter((e) => !e.scratched);
  if (!ev.entries.length) todo.push(isRoutine(ev) ? "No routines" : "No swimmers");
  const noDraw = swimming.filter((e) => e.draw === null).length;
  if (noDraw) todo.push(`${s(noDraw, "entry", "entries")} without a draw number`);
  if (isRoutine(ev)) {
    const noCard = ev.entries.filter((e) => !e.scratched && !e.elements.length).length;
    if (noCard) todo.push(`${s(noCard, "coach card")} missing`);
  }
  return { todo, notes };
}

export function setupState(store: Store) {
  const names = new Map<string, string>();
  for (const n of store.state.events.flatMap(judgeNames)) names.set(judgeKey(n), n);
  return {
    rev: store.state.rev,
    competition: store.state.competition,
    options: {
      figureRuleSets: Object.values(RULE_SETS).map((r) => ({ id: r.id, judges: r.judges, description: r.description })),
      presets: ROUTINE_PRESETS,
    },
    judges: [...names.values()].sort().map((name) => ({
      name, events: store.state.events.filter((ev) => judgeNames(ev).some((n) => judgeKey(n) === judgeKey(name))).map((ev) => ev.title),
    })),
    events: store.state.events.map((ev) => ({
      id: ev.id, kind: isRoutine(ev) ? "routine" : "figures", details: detailsOf(ev), panel: panelOf(ev),
      entries: (ev.entries as Entry[]).map((e) => ({
        id: e.id, name: e.name, club: e.club, draw: e.draw, scratched: e.scratched, ranked: e.ranked, rankedNote: e.rankedNote,
        ...(isRoutine(ev) ? { elements: (e as RoutineEntry).elements, stamp: stamp((e as RoutineEntry).elements) } : {}),
      })),
      stamps: { details: stamp(detailsOf(ev)), panel: stamp(panelOf(ev)), entries: stamp(entriesOf(ev)) },
      started: started(store, ev), published: ev.versions.length, changedSincePublish: store.view(ev).changedSincePublish, ...readiness(ev),
    })),
  };
}

// ---------- Novice rule ----------

/** Entries that the Novice rule stops from ranking. Figures only, as at NAG 2026. */
function noviceHits(store: Store): Map<string, { ev: ScoringEvent; en: Entry; reason: string }> {
  const figures = store.state.events.filter((ev) => !isRoutine(ev));
  const copies = figures.map((ev) => ({ id: ev.id, novice: ev.novice, entries: (ev.entries as Entry[]).map((e) => ({ name: e.name, club: e.club, ranked: true })) }));
  const reason = applyEligibility(copies)[0]?.reason ?? "";
  const hits = new Map<string, { ev: ScoringEvent; en: Entry; reason: string }>();
  copies.forEach((c, i) => c.entries.forEach((e, k) => { const en = (figures[i].entries as Entry[])[k]; if (!e.ranked) hits.set(en.id, { ev: figures[i], en, reason }); }));
  return hits;
}

/**
 * Make a change, then apply the Novice rule to entries it newly affects. An entry the
 * recorder has since set to rank is left alone by later, unrelated changes.
 */
function withNoviceRule(store: Store, change: () => void): string[] {
  const before = noviceHits(store);
  change();
  const messages: string[] = [];
  for (const [id, { ev, en, reason }] of noviceHits(store)) {
    if (before.has(id) || !en.ranked) continue;
    en.ranked = false;
    en.rankedNote = reason;
    store.log({ who: "system", action: "entry-status", eventId: ev.id, entryId: en.id, detail: `${en.name} set to not rank`, reason });
    messages.push(`${en.name} is set to not rank in ${ev.title}: also entered in a Novice event. The chief recorder can change that.`);
  }
  return messages;
}

// ---------- competition ----------

export function saveCompetition(store: Store, sess: Session, b: any) {
  const name = text(b.name, "a competition name"), venue = text(b.venue, "the venue", false);
  const old = store.state.competition;
  if (old.name === name && old.venue === venue) throw new StoreError("nothing changed");
  store.state.competition = { name, venue };
  store.log({ who: sess.name, action: "setup", detail: `Competition set to ${name}${venue ? `, ${venue}` : ""} (was ${old.name}${old.venue ? `, ${old.venue}` : ""})` });
  store.save();
}

/** Put the current competition in the archive folder and start an empty one. */
export function newCompetition(store: Store, sess: Session, b: any) {
  const name = text(b.name, "a competition name"), venue = text(b.venue, "the venue", false);
  const old = store.state.competition.name;
  if (store.state.events.length && text(b.confirm, "the current competition's name to confirm").toUpperCase() !== old.trim().replace(/\s+/g, " ").toUpperCase()) throw new StoreError(`type "${old}" to confirm`);
  const folder = store.startNew({ name, venue });
  store.log({ who: sess.name, action: "setup", detail: `New competition ${name}. The previous one (${old}) is in ${folder}` });
  store.save();
  return folder;
}

// ---------- events ----------

function readFigures(v: unknown): FigureDef[] {
  const figures = list(v, "figures").map((f, i) => ({ name: text(f?.name, `the name of figure ${i + 1}`), dd: decimal(f?.dd, `DD of figure ${i + 1}`, 9.9) }));
  if (!figures.length) throw new StoreError("enter at least one figure");
  return figures;
}

function readFactors(b: any) {
  const elementFactors: Partial<Record<ElementType, string>> = {};
  for (const t of ELEMENT_TYPES) if (String(b.elementFactors?.[t] ?? "").trim()) elementFactors[t] = decimal(b.elementFactors[t], `${t} factor`, 99);
  if (!Object.keys(elementFactors).length) throw new StoreError("enter a factor for at least one element type");
  const artisticFactors = Object.fromEntries(COMPONENTS.map((c) => [c, decimal(b.artisticFactors?.[c], `${c} factor`, 99)])) as Record<ArtisticComponent, string>;
  if (elementFactors.ACRO === undefined) return { elementFactors, artisticFactors };
  // The base mark of an acrobatic depends on it.
  if (b.acrobatics !== "pair" && b.acrobatics !== "team") throw new StoreError("this event has a factor for ACRO, so say whether its acrobatics are pair or team");
  return { elementFactors, artisticFactors, acrobatics: b.acrobatics as AcrobaticKind };
}

const resize = (names: string[], n: number) => Array.from({ length: n }, (_, i) => names[i] ?? "");

/** Add an event, or change an event's title, figures, panel size or factors. */
export function saveEvent(store: Store, sess: Session, b: any): { id: string; messages: string[] } {
  const title = text(b.title, "an event title"), novice = !!b.novice;
  const old = b.id ? store.event(b.id) : null;
  if (store.state.events.some((e) => e !== old && e.title.toUpperCase() === title.toUpperCase())) throw new StoreError(`there is already an event called ${title}`);
  if (old) checkStamp(b.stamp, detailsOf(old));
  const routine = old ? isRoutine(old) : b.kind === "routine";
  if (!old && !["figures", "routine"].includes(b.kind)) throw new StoreError("choose figures or a routine event");
  const id = old?.id ?? `ev-${randomUUID().slice(0, 8)}`;
  const reason = old ? reasonFor(store, old, b.reason) : undefined;
  const marked = !!old && hasMarks(store, `${old.id}|`);

  let next: ScoringEvent;
  if (routine) {
    const was = old as RoutineEvent | null;
    const ruleSet = was?.ruleSet ?? Object.keys(ROUTINE_RULE_SETS)[0];
    const rules = ROUTINE_RULE_SETS[ruleSet];
    const sync = !!b.sync;
    if (was && marked && sync !== was.panels.S.length > 0) throw new StoreError("marks are already in, so synchronisation can't be switched on or off");
    const panels = was
      ? { ...was.panels, S: resize(was.panels.S, sync ? rules.sync.judges : 0) }
      : { E: resize([], rules.judges), A: resize([], rules.judges), S: resize([], sync ? rules.sync.judges : 0), D: resize([], DIFFICULTY_SEATS) };
    next = { kind: "routine", id, title, ruleSet, novice, ...readFactors(b), panels, entries: was?.entries ?? [], versions: was?.versions ?? [] };
    checkRoutineShape(next);
  } else {
    const was = old as FiguresEvent | null;
    if (!Object.hasOwn(RULE_SETS, String(b.ruleSet))) throw new StoreError("choose the number of judges");
    const figures = readFigures(b.figures);
    if (was && marked) {
      if (b.ruleSet !== was.ruleSet) throw new StoreError("marks are already in, so the number of judges can't change");
      if (figures.length !== was.figures.length) throw new StoreError("marks are already in, so figures can't be added or removed. You can still correct a name or DD");
    }
    if (was?.entries.some((e) => e.penalties.some((p) => (p.figure ?? -1) >= figures.length))) throw new StoreError("a penalty is listed against a figure you are removing");
    next = { kind: "figures", id, title, ruleSet: b.ruleSet, novice, figures, judges: resize(was?.judges ?? [], RULE_SETS[b.ruleSet].judges), entries: was?.entries ?? [], versions: was?.versions ?? [] };
  }
  if (old && stamp(detailsOf(old)) === stamp(detailsOf(next))) throw new StoreError("nothing changed");

  const messages = withNoviceRule(store, () => {
    const i = store.state.events.findIndex((e) => e === old);
    if (i >= 0) store.state.events[i] = next; else store.state.events.push(next);
  });
  if (old) logOutReplacedJudges(store, next);
  store.log({ who: sess.name, action: "setup", eventId: id, reason, detail: old ? `Event changed: ${describeChange(detailsOf(old), detailsOf(next))}` : `Event added: ${title}` });
  store.save();
  return { id, messages };
}

function describeChange(a: Record<string, unknown>, b: Record<string, unknown>) {
  const show = (v: any): string => (Array.isArray(v) ? v.map((f) => `${f.name} ${f.dd}`).join(", ") : typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v) || "none");
  const label: Record<string, string> = { elementFactors: "element factors", artisticFactors: "artistic factors", ruleSet: "panel", sync: "synchronisation" };
  return Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${label[k] ?? k} ${show(a[k])} -> ${show(b[k])}`).join("; ");
}

export function deleteEvent(store: Store, sess: Session, b: any) {
  const ev = store.event(b.id);
  if (started(store, ev)) throw new StoreError("this event has marks or published results, so it can't be deleted");
  store.state.events = store.state.events.filter((e) => e !== ev);
  for (const [t, x] of Object.entries(store.state.sessions)) if (x.role === "judge" && x.eventId === ev.id) delete store.state.sessions[t];
  store.log({ who: sess.name, action: "setup", eventId: ev.id, detail: `Event deleted: ${ev.title} (${ev.entries.length} entries)` });
  store.save();
}

// ---------- judges ----------

const seatName = (ev: ScoringEvent, p: Panel | null, i: number) => (p ? `${PANELS[p]} ${p === "D" ? "controller " : "J"}${i + 1}` : `J${i + 1}`);

function logOutReplacedJudges(store: Store, ev: ScoringEvent) {
  for (const [t, x] of Object.entries(store.state.sessions)) {
    if (x.role !== "judge" || x.eventId !== ev.id) continue;
    const name = isRoutine(ev) ? ev.panels[x.panel!]?.[x.seat! - 1] : ev.judges[x.seat! - 1];
    if (!name || judgeKey(name) !== judgeKey(x.name)) delete store.state.sessions[t];
  }
}

export function savePanel(store: Store, sess: Session, b: any) {
  const ev = store.event(b.id);
  checkStamp(b.stamp, panelOf(ev));
  const reason = reasonFor(store, ev, b.reason);
  // A judge keeps one spelling everywhere, because the PIN goes with the name.
  const known = new Map(store.state.events.flatMap(judgeNames).map((n) => [judgeKey(n), n]));
  const read = (v: unknown, size: number, what: string) => {
    const names = list(v, what).map((n) => text(n, what, false));
    if (names.length !== size) throw new StoreError(`${what} needs ${size} seats`);
    return names.map((n) => (n ? known.get(judgeKey(n)) ?? (known.set(judgeKey(n), n), n) : ""));
  };
  const changes: string[] = [];
  const compare = (was: string[], now: string[], p: Panel | null) => now.forEach((n, i) => { if (n !== was[i]) changes.push(`${seatName(ev, p, i)} ${was[i] || "nobody"} -> ${n || "nobody"}`); });
  if (isRoutine(ev)) {
    const ids = Object.keys(PANELS) as Panel[];
    const panels = Object.fromEntries(ids.map((p) => [p, read(b.panel?.[p], ev.panels[p].length, PANELS[p])])) as Record<Panel, string[]>;
    for (const p of ids) compare(ev.panels[p], panels[p], p);
    if (changes.length) ev.panels = panels;
  } else {
    const judges = read(b.panel, ev.judges.length, "the panel");
    compare(ev.judges, judges, null);
    if (changes.length) ev.judges = judges;
  }
  if (!changes.length) throw new StoreError("nothing changed");
  store.ensureJudgePins();
  logOutReplacedJudges(store, ev);
  store.log({ who: sess.name, action: "setup", eventId: ev.id, reason, detail: `Judges: ${changes.join("; ")}` });
  store.save();
}

/** Correct the spelling of a judge's name in every event. They keep their PIN and stay logged in. */
export function renameJudge(store: Store, sess: Session, b: any) {
  const from = judgeKey(String(b.from ?? "")), to = text(b.to, "the correct name");
  const events = store.state.events.filter((ev) => judgeNames(ev).some((n) => judgeKey(n) === from));
  if (!events.length) throw new StoreError("no such judge", 404);
  if (judgeKey(to) !== from && store.state.events.flatMap(judgeNames).some((n) => judgeKey(n) === judgeKey(to))) throw new StoreError(`${to} is already a judge here. To swap judges, change the seats in the event`);
  const reason = events.some((ev) => started(store, ev)) ? requireReason(b.reason) : String(b.reason ?? "").trim() || undefined;
  const fix = (names: string[]) => names.map((n) => (judgeKey(n) === from ? to : n));
  const old = judgeNames(events[0]).find((n) => judgeKey(n) === from)!;
  if (old === to) throw new StoreError("nothing changed");
  for (const ev of events) {
    if (isRoutine(ev)) ev.panels = Object.fromEntries(Object.entries(ev.panels).map(([p, names]) => [p, fix(names)])) as Record<Panel, string[]>;
    else ev.judges = fix(ev.judges);
    store.log({ who: sess.name, action: "setup", eventId: ev.id, reason, detail: `Judge's name corrected: ${old} -> ${to}` });
  }
  const pin = store.state.judgePins[from];
  delete store.state.judgePins[from];
  store.state.judgePins[judgeKey(to)] = pin;
  for (const x of Object.values(store.state.sessions)) if (x.role === "judge" && judgeKey(x.name) === from) x.name = to;
  store.save();
}

// ---------- swimmers and routines ----------

/** Replace the entry list. Rows with an id keep their marks, coach card, penalties and status. */
export function saveEntries(store: Store, sess: Session, b: any): string[] {
  const ev = store.event(b.id);
  checkStamp(b.stamp, entriesOf(ev));
  const reason = reasonFor(store, ev, b.reason);
  const current = ev.entries as Entry[];
  const ids = new Set<string>(), names = new Set<string>(), draws = new Map<number, string>();
  const rows = list(b.entries, "entries").map((r, i) => {
    const name = text(r?.name, `a name in row ${i + 1}`), club = text(r?.club, `the club in row ${i + 1}`, false);
    const d = String(r?.draw ?? "").trim();
    if (d && !/^[1-9]\d{0,2}$/.test(d)) throw new StoreError(`${name}: draw "${d}" must be a whole number`);
    const draw = d ? Number(d) : null;
    const key = `${name}|${club}`.toUpperCase();
    if (names.has(key)) throw new StoreError(`${name}${club ? ` (${club})` : ""} is entered twice`);
    names.add(key);
    if (draw !== null && draws.has(draw)) throw new StoreError(`${draws.get(draw)} and ${name} both have draw ${draw}`);
    if (draw !== null) draws.set(draw, name);
    const old = r?.id ? current.find((e) => e.id === r.id) : undefined;
    if (r?.id && (!old || ids.has(r.id))) throw new StoreError(`no entry ${r.id}`, 404);
    if (old) ids.add(old.id);
    return { old, name, club, draw };
  });
  for (const e of current.filter((x) => !ids.has(x.id))) {
    if (hasMarks(store, `${ev.id}|${e.id}|`) || e.scratched || e.penalties.length || ev.versions.some((v) => v.sheet.event.entries.some((x) => x.id === e.id))) {
      throw new StoreError(`${e.name} has marks, a penalty, a scratch or a published result, so can't be removed. Scratch the entry on the recorder screen instead`);
    }
  }
  const changes: string[] = [];
  const show = (e: { name: string; club: string; draw: number | null }) => `${e.name}${e.club ? ` (${e.club})` : ""}, draw ${e.draw ?? "none"}`;
  for (const r of rows) {
    if (!r.old) changes.push(`added ${show(r)}`);
    else if (show(r.old) !== show(r)) changes.push(`${show(r.old)} -> ${show(r)}`);
  }
  for (const e of current.filter((x) => !ids.has(x.id))) changes.push(`removed ${show(e)}`);
  if (!changes.length) throw new StoreError("nothing changed");

  const messages = withNoviceRule(store, () => {
    (ev as { entries: Entry[] }).entries = rows.map(({ old, name, club, draw }) => (old
      ? { ...old, name, club, draw }
      : { id: `en-${randomUUID().slice(0, 8)}`, name, club, draw, scratched: false, ranked: true, penalties: [], ...(isRoutine(ev) ? { elements: [] } : {}) }));
  });
  store.log({ who: sess.name, action: "setup", eventId: ev.id, reason, detail: `Entries: ${changes.join("; ")}` });
  store.save();
  return messages;
}

/** Enter or correct one routine's coach card. */
export function saveCoachCard(store: Store, sess: Session, b: any) {
  const ev = store.routineEvent(b.id), en = store.entry(ev, b.entryId) as RoutineEntry;
  checkStamp(b.stamp, en.elements);
  const prefix = `${ev.id}|${en.id}|`;
  const marked = hasMarks(store, prefix);
  const reason = marked || ev.versions.length ? requireReason(b.reason) : String(b.reason ?? "").trim() || undefined;
  const elements = list(b.elements, "elements").map((el, i) => {
    const code = elementCode(el?.code);
    if (ev.elementFactors[elementType(code)] === undefined) throw new StoreError(`element ${i + 1}: ${code} is not used in this event (it has no factor for ${elementType(code)})`);
    if (code === "ACRO" && !ev.acrobatics) throw new StoreError("first say in the event details whether acrobatics are pair or team");
    return { code, dd: decimal(el?.dd, `DD of element ${i + 1} (${code})`, 100) };
  });
  if (JSON.stringify(elements) === JSON.stringify(en.elements)) throw new StoreError("nothing changed");

  // Marks belong to an element by its position, so rows that have marks must stay where they are.
  const last = Math.max(-1, ...Object.keys(store.state.marks).filter((k) => k.startsWith(prefix)).map((k) => /^[ED](\d+)$/.exec(k.slice(prefix.length).split("|")[0])).filter((m) => m !== null).map((m) => Number(m[1])));
  if (elements.length <= last) throw new StoreError(`element ${last + 1} already has marks, so it can't be removed`);
  if (elements.length !== en.elements.length && en.elements.slice(0, last + 1).some((el, i) => el.code !== elements[i].code)) throw new StoreError("marks are already in, so elements can only be added or removed at the end. Judges' marks would no longer match the elements");
  if (en.penalties.some((p) => (p.figure ?? -1) >= elements.length)) throw new StoreError("a penalty is listed against an element you are removing");

  const show = (els: { code: string; dd: string }[]) => els.map((e) => `${e.code} ${e.dd}`).join(", ") || "none";
  const detail = en.elements.length ? `${show(en.elements)} -> ${show(elements)}` : show(elements);
  en.elements = elements;
  store.log({ who: sess.name, action: "setup", eventId: ev.id, entryId: en.id, reason, detail: `${en.name}, coach card: ${detail}` });
  store.save();
}
