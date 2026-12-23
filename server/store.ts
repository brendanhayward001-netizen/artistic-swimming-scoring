// Competition state: figures and routine events, entries, judge marks, recorder corrections, published versions and the audit trail.
// Everything is kept in one JSON file (written atomically after every change)
// plus an append-only audit log, so the laptop can be restarted mid-session.

import { readFileSync, writeFileSync, renameSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, randomInt } from "node:crypto";
import { Q, RULE_SETS, scoreEvent, scoreFigure, ScoringError } from "../src/index.ts";
import type { FigureDef, FiguresEntryInput } from "../src/index.ts";
import { StoreError } from "./errors.ts";
import {
  PANELS, cardSeat, cardSize, checkRoutineEvent, checkValue, isVacant, parseSlot, routineRules, routineSlotKey, showValue, slotLabel, viewRoutineEntries,
} from "./routine-event.ts";
import type { Panel, RoutineEntry, RoutineEvent, RoutineView } from "./routine-event.ts";

export { StoreError };

/** `figure` is the figure, or in a routine the element, the penalty is listed against. */
export interface PenaltyRec { id: string; figure: number | null; points: string; reason: string; by: string; at: string }

export interface Entry {
  id: string;
  name: string;
  club: string;
  draw: number | null;
  scratched: boolean;
  ranked: boolean;
  /** Why the entry does not rank (shown on the results sheet). */
  rankedNote?: string;
  penalties: PenaltyRec[];
}

export interface FiguresEvent {
  kind?: "figures";
  id: string;
  title: string;
  ruleSet: string;
  novice: boolean;
  figures: FigureDef[];
  /** Judge names by seat (J1 = index 0). The same panel judges every figure for now. */
  judges: string[];
  entries: Entry[];
  versions: PublishedVersion[];
}

export type ScoringEvent = FiguresEvent | RoutineEvent;
export const isRoutine = (ev: ScoringEvent): ev is RoutineEvent => ev.kind === "routine";

export interface MarkRec {
  value: string;
  submissionId: string;
  source: "tablet" | "recorder";
  by: string;
  /** When the judge entered it on the tablet (tablet clock). */
  enteredAt: string;
  /** When the server stored it. */
  receivedAt: string;
}

export interface CardRec { submissionId: string; by: string; enteredAt: string; receivedAt: string; note?: string }

export interface AuditRec {
  seq: number;
  at: string;
  who: string;
  action: string;
  eventId?: string;
  entryId?: string;
  detail: string;
  reason?: string;
}

export interface Session { token: string; role: "judge" | "recorder"; name: string; eventId?: string; panel?: Panel; seat?: number; device?: string; createdAt: string; lastSeen: string }

export interface PublishedVersion { version: number; publishedAt: string; publishedBy: string; note?: string; auditSeq: number; sheet: SheetSnapshot }

export interface State {
  competition: { name: string; venue: string };
  /** Each judge's own PIN, keyed by judgeKey(name). A judge keeps the same PIN across events. */
  judgePins: Record<string, string>;
  recorderPin: string;
  events: ScoringEvent[];
  marks: Record<string, MarkRec>;
  /** Routine cards received from tablets, keyed event|entry|panel|seat. */
  cards: Record<string, CardRec>;
  audit: AuditRec[];
  sessions: Record<string, Session>;
  seq: number;
  /** Bumped on every change so screens can poll cheaply. */
  rev: number;
}

// ---------- computed views ----------

export interface EntryView {
  id: string; name: string; club: string; draw: number | null;
  status: "ranked" | "unranked" | "scratched" | "incomplete";
  rank: number | null;
  rankedNote?: string;
  /** Empty for routines. */
  figures: { marks: (string | null)[]; cancelled: number[]; score: string | null }[];
  routine?: RoutineView;
  penalties: PenaltyRec[];
  penaltyTotal: string;
  total: string | null;
  missing: number;
}

export interface EventView {
  kind: "figures" | "routine";
  id: string; title: string; ruleSet: string; novice: boolean; figures: FigureDef[];
  /** Figures: the panel by seat. Empty for routines, which have `panels`. */
  judges: string[];
  panels?: Record<Panel, string[]>;
  entries: EntryView[];
  missingMarks: number;
  problems: string[];
  versions: { version: number; publishedAt: string; publishedBy: string; note?: string }[];
  changedSincePublish: boolean;
}

export interface SheetSnapshot {
  competition: { name: string; venue: string };
  event: Omit<EventView, "versions" | "changedSincePublish" | "missingMarks" | "problems">;
  rules: string;
  /** Audit records for this event since the previous version: what was corrected and why. */
  changes: AuditRec[];
}

export const markKey = (eventId: string, entryId: string, figure: number, seat: number) => `${eventId}|${entryId}|${figure}|${seat}`;

const now = () => new Date().toISOString();

export class Store {
  state: State;
  private file: string;
  private auditFile: string;

  dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, "state.json");
    this.auditFile = join(dataDir, "audit.jsonl");
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, "utf8"))
      : blankState();
    delete (this.state as any).judgePin; // shared PIN from the first prototype
    this.state.judgePins ??= {};
    this.state.cards ??= {};
    if (this.ensureJudgePins()) this.save();
  }

  save() {
    this.state.rev++;
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.state));
    renameSync(tmp, this.file);
  }

  /**
   * Move this competition to an archive folder and start an empty one. The recorder PIN and
   * recorder logins stay; judges get new PINs. Returns the archive folder. The caller saves.
   */
  startNew(competition: State["competition"]) {
    const slug = this.state.competition.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    const folder = join(this.dataDir, "archive", `${now().replace(/[:.]/g, "-")}${slug ? `-${slug}` : ""}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "state.json"), JSON.stringify(this.state));
    if (existsSync(this.auditFile)) renameSync(this.auditFile, join(folder, "audit.jsonl"));
    const { recorderPin, sessions, rev } = this.state;
    this.state = {
      ...blankState(), competition, recorderPin, rev,
      sessions: Object.fromEntries(Object.entries(sessions).filter(([, x]) => x.role === "recorder")),
    };
    return folder;
  }

  log(rec: Omit<AuditRec, "seq" | "at">) {
    const full: AuditRec = { seq: ++this.state.seq, at: now(), ...rec };
    this.state.audit.push(full);
    appendFileSync(this.auditFile, JSON.stringify(full) + "\n");
    return full;
  }

  event(id: string) {
    const ev = this.state.events.find((e) => e.id === id);
    if (!ev) throw new StoreError(`no event ${id}`, 404);
    return ev;
  }

  routineEvent(id: string) {
    const ev = this.event(id);
    if (!isRoutine(ev)) throw new StoreError(`${ev.title} is not a routine event`);
    return ev;
  }

  figuresEvent(id: string) {
    const ev = this.event(id);
    if (isRoutine(ev)) throw new StoreError(`${ev.title} is not a figures event`);
    return ev;
  }

  /** Add or replace a routine event, after checking its setup. */
  putRoutineEvent(ev: RoutineEvent) {
    checkRoutineEvent(ev);
    const i = this.state.events.findIndex((e) => e.id === ev.id);
    if (i >= 0) this.state.events[i] = ev; else this.state.events.push(ev);
  }

  entry<E extends ScoringEvent>(ev: E, id: string): E["entries"][number] {
    const en = (ev.entries as Entry[]).find((e) => e.id === id) as E["entries"][number] | undefined;
    if (!en) throw new StoreError(`no entry ${id} in ${ev.title}`, 404);
    return en;
  }

  rules(ev: FiguresEvent) {
    const r = RULE_SETS[ev.ruleSet];
    if (!r) throw new StoreError(`unknown rule set ${ev.ruleSet}`);
    return r;
  }

  /** Check a mark against the event's rule set; returns it normalised to one decimal. */
  checkMark(ev: FiguresEvent, value: string) {
    const r = this.rules(ev);
    let q: Q;
    try { q = Q.parse(String(value)); } catch { throw new StoreError(`"${value}" is not a mark`); }
    if (q.cmp(Q.parse(r.marks.min)) < 0 || q.cmp(Q.parse(r.marks.max)) > 0) throw new StoreError(`mark must be ${r.marks.min} to ${r.marks.max}`);
    if (q.div(Q.parse(r.marks.step)).d !== 1n) throw new StoreError(`mark must be in steps of ${r.marks.step}`);
    return q.toFixed(1);
  }

  // ---------- sessions ----------

  login(body: any, device: string): Session {
    const s = this.state;
    let session: Session;
    if (body.role === "recorder") {
      if (String(body.pin) !== s.recorderPin) throw new StoreError("wrong PIN", 401);
      const name = String(body.name ?? "").trim();
      if (!name) throw new StoreError("enter your name");
      session = { token: randomUUID(), role: "recorder", name, device, createdAt: now(), lastSeen: now() };
    } else if (body.role === "judge") {
      const ev = this.event(body.eventId);
      const seat = Number(body.seat);
      const panel = isRoutine(ev) ? (body.panel as Panel) : undefined;
      const names = isRoutine(ev) ? (Object.hasOwn(PANELS, String(panel)) ? ev.panels[panel!] : []) : ev.judges;
      if (!(Number.isInteger(seat) && seat >= 1 && seat <= names.length)) throw new StoreError("choose a judge seat");
      const name = names[seat - 1];
      if (!name) throw new StoreError("no judge is assigned to that seat yet");
      const pin = s.judgePins[judgeKey(name)];
      if (!pin || String(body.pin ?? "").trim() !== pin) throw new StoreError(`wrong PIN for ${name}`, 401);
      session = { token: randomUUID(), role: "judge", name, eventId: ev.id, ...(panel ? { panel } : {}), seat, device, createdAt: now(), lastSeen: now() };
    } else throw new StoreError("unknown role");
    s.sessions[session.token] = session;
    this.log({ who: session.name, action: "login", eventId: session.eventId, detail: session.role === "judge" ? `${session.panel ? `${PANELS[session.panel]} ${session.seat}` : `Judge J${session.seat}`} logged in (${device})` : `Recorder logged in (${device})` });
    this.save();
    return session;
  }

  /** Give every judge on any panel a PIN of their own. Returns true if any were added. */
  ensureJudgePins() {
    let added = false;
    const used = new Set(Object.values(this.state.judgePins));
    for (const name of this.state.events.flatMap(judgeNames)) {
      const k = judgeKey(name);
      if (!name || this.state.judgePins[k]) continue;
      this.state.judgePins[k] = newPin(used);
      used.add(this.state.judgePins[k]);
      added = true;
    }
    return added;
  }

  resetJudgePin(sess: Session, b: { judge: string; reason: string }) {
    const reason = requireReason(b.reason);
    const k = judgeKey(String(b.judge ?? ""));
    if (!this.state.judgePins[k]) throw new StoreError("no such judge", 404);
    const used = new Set(Object.values(this.state.judgePins));
    this.state.judgePins[k] = newPin(used);
    // Log out that judge's tablets: the old PIN might be known to someone else.
    for (const [t, x] of Object.entries(this.state.sessions)) if (x.role === "judge" && judgeKey(x.name) === k) delete this.state.sessions[t];
    this.log({ who: sess.name, action: "reset-pin", detail: `New PIN issued to judge ${b.judge}; their tablets were logged out`, reason });
    this.save();
  }

  auth(token: string | undefined, role: Session["role"]) {
    const sess = token ? this.state.sessions[token] : undefined;
    if (!sess || sess.role !== role) throw new StoreError("not logged in", 401);
    sess.lastSeen = now(); // not saved on its own: heartbeat only
    return sess;
  }

  // ---------- judge ----------

  lineup(sess: Session) {
    const ev = this.event(sess.eventId!);
    if (isRoutine(ev)) return this.routineLineup(sess, ev);
    // One panel judges every figure, so the tablet gets all of them. Keyed "figure|entryId".
    const myMarks: Record<string, { value: string; submissionId: string; source: string }> = {};
    ev.figures.forEach((_, f) => {
      for (const en of ev.entries) {
        const m = this.state.marks[markKey(ev.id, en.id, f, sess.seat!)];
        if (m) myMarks[`${f}|${en.id}`] = { value: m.value, submissionId: m.submissionId, source: m.source };
      }
    });
    return {
      kind: "figures" as const,
      competition: this.state.competition,
      event: { id: ev.id, title: ev.title },
      figures: ev.figures,
      seat: sess.seat!, judge: sess.name,
      entries: [...ev.entries].sort(byDraw).map((e) => ({ id: e.id, name: e.name, club: e.club, draw: e.draw, scratched: e.scratched })),
      myMarks,
    };
  }

  /** What one seat needs for a routine event. A card is only listed once the server has all of it. */
  private routineLineup(sess: Session, ev: RoutineEvent) {
    const panel = sess.panel!, seat = cardSeat(panel, sess.seat!);
    const cards: Record<string, { values: (string | null)[]; submissionId?: string; by: string; note?: string }> = {};
    for (const en of ev.entries) {
      const recs = Array.from({ length: cardSize(panel, en) }, (_, i) => this.state.marks[routineSlotKey(ev.id, en.id, `${panel}${i}`, seat)]);
      const card = this.state.cards[cardKey(ev.id, en.id, panel, seat)];
      if (!card && (!recs.length || recs.some((x) => !x))) continue;
      cards[en.id] = { values: recs.map((x) => x?.value ?? null), submissionId: card?.submissionId, by: card?.by ?? "chief recorder", note: card?.note };
    }
    const rules = routineRules(ev);
    return {
      kind: "routine" as const,
      competition: this.state.competition,
      event: { id: ev.id, title: ev.title },
      panel, panelName: PANELS[panel], seat: sess.seat!, judge: sess.name,
      marks: rules.marks, syncDeductions: rules.sync.deductions,
      entries: [...ev.entries].sort(byDraw).map((e) => ({ id: e.id, name: e.name, club: e.club, draw: e.draw, scratched: e.scratched, elements: e.elements })),
      cards,
    };
  }

  /**
   * Store whole routine cards sent from a tablet. A resend of a stored card is
   * acknowledged again; a second, different card for the same seat is refused.
   * Marks the recorder already entered for this judge are kept, and any
   * difference is logged.
   */
  submitCards(sess: Session, subs: { submissionId: string; entryId: string; values: string[]; enteredAt?: string }[]) {
    const ev = this.routineEvent(sess.eventId!);
    const panel = sess.panel!, seat = cardSeat(panel, sess.seat!);
    const results: { submissionId: string; status: "accepted" | "conflict" | "rejected"; message?: string }[] = [];
    let changed = false;
    for (const sub of subs) {
      try {
        if (!sub.submissionId) throw new StoreError("missing submission id");
        const en = this.entry(ev, sub.entryId);
        const key = cardKey(ev.id, en.id, panel, seat);
        const existing = this.state.cards[key];
        if (existing) {
          results.push(existing.submissionId === sub.submissionId
            ? { submissionId: sub.submissionId, status: "accepted" }
            : { submissionId: sub.submissionId, status: "conflict", message: `The server already has this card, sent by ${existing.by}. Ask the chief recorder to correct it.` });
          continue;
        }
        if (en.scratched) throw new StoreError(`${en.name} is scratched`);
        if (!Array.isArray(sub.values) || sub.values.length !== cardSize(panel, en) || !sub.values.length) throw new StoreError("the card is not complete");
        const values = sub.values.map((v) => checkValue(ev, panel, v, "tablet"));
        const by = panel === "D" ? sess.name : `J${seat} ${sess.name}`;
        const stamp = { submissionId: sub.submissionId, by, enteredAt: sub.enteredAt ?? now(), receivedAt: now() };
        const kept: string[] = [];
        values.forEach((value, i) => {
          const k = routineSlotKey(ev.id, en.id, `${panel}${i}`, seat);
          const old = this.state.marks[k];
          if (!old) this.state.marks[k] = { value, source: "tablet", ...stamp };
          else if (old.value !== value) kept.push(`${slotLabel(panel, i, en)}: ${showValue(old.value)} kept, tablet sent ${showValue(value)}`);
        });
        const note = kept.length ? `The chief recorder had already entered marks for you. ${kept.join("; ")}.` : undefined;
        this.state.cards[key] = { ...stamp, note };
        if (note) this.log({ who: by, action: "late-card", eventId: ev.id, entryId: en.id, detail: `${en.name}, ${PANELS[panel]}: card arrived after the recorder had entered marks. ${kept.join("; ")}` });
        changed = true;
        results.push({ submissionId: sub.submissionId, status: "accepted" });
      } catch (e) {
        if (!(e instanceof StoreError)) throw e;
        results.push({ submissionId: sub.submissionId, status: "rejected", message: e.message });
      }
    }
    if (changed) this.save();
    return results;
  }

  /**
   * Store marks sent from a tablet. Safe to call again with the same submissions
   * (a tablet that lost the reply just resends): duplicates are acknowledged, not doubled.
   * A judge cannot overwrite a mark the server already holds; that needs the recorder.
   */
  submitMarks(sess: Session, subs: { submissionId: string; entryId: string; figure: number; value: string; enteredAt?: string }[]) {
    const ev = this.figuresEvent(sess.eventId!);
    const results = [];
    let changed = false;
    for (const sub of subs) {
      try {
        if (!sub.submissionId) throw new StoreError("missing submission id");
        const en = this.entry(ev, sub.entryId);
        const figure = Number(sub.figure);
        if (!(Number.isInteger(figure) && figure >= 0 && figure < ev.figures.length)) throw new StoreError("no such figure");
        const key = markKey(ev.id, en.id, figure, sess.seat!);
        const existing = this.state.marks[key];
        if (existing?.submissionId === sub.submissionId) { results.push({ submissionId: sub.submissionId, status: "accepted", value: existing.value }); continue; }
        if (existing) {
          results.push({ submissionId: sub.submissionId, status: "conflict", value: existing.value, message: `The server already has ${existing.value} for this swimmer. Ask the chief recorder to correct it.` });
          continue;
        }
        if (en.scratched) throw new StoreError(`${en.name} is scratched`);
        const value = this.checkMark(ev, sub.value);
        this.state.marks[key] = { value, submissionId: sub.submissionId, source: "tablet", by: `J${sess.seat} ${sess.name}`, enteredAt: sub.enteredAt ?? now(), receivedAt: now() };
        changed = true;
        results.push({ submissionId: sub.submissionId, status: "accepted", value });
      } catch (e) {
        if (!(e instanceof StoreError)) throw e;
        results.push({ submissionId: sub.submissionId, status: "rejected", message: e.message });
      }
    }
    if (changed) this.save();
    return results;
  }

  // ---------- recorder ----------

  correctMark(sess: Session, b: { eventId: string; entryId: string; figure: number; seat: number; value: string | null; reason: string }) {
    const reason = requireReason(b.reason);
    const ev = this.figuresEvent(b.eventId), en = this.entry(ev, b.entryId);
    const figure = Number(b.figure), seat = Number(b.seat);
    if (!(figure >= 0 && figure < ev.figures.length) || !(seat >= 1 && seat <= this.rules(ev).judges)) throw new StoreError("bad figure or seat");
    const key = markKey(ev.id, en.id, figure, seat);
    const old = this.state.marks[key];
    const value = b.value === null || b.value === "" ? null : this.checkMark(ev, b.value);
    if ((old?.value ?? null) === value) throw new StoreError("that is already the mark");
    if (value === null) delete this.state.marks[key];
    else this.state.marks[key] = { value, submissionId: randomUUID(), source: "recorder", by: sess.name, enteredAt: now(), receivedAt: now() };
    this.log({ who: sess.name, action: old ? "correct-mark" : "enter-mark", eventId: ev.id, entryId: en.id, reason,
      detail: `${en.name}, figure ${figure + 1} (${ev.figures[figure].name}), J${seat}: ${old ? old.value : "no mark"} -> ${value ?? "no mark"}` });
    this.save();
  }

  /**
   * Correct or enter values on one seat's routine card, with one reason. All or
   * nothing: one bad value leaves the card as it was. null removes a value.
   */
  correctCard(sess: Session, b: { eventId: string; entryId: string; seat: number; changes: { slot: string; value: string | null }[]; reason: string }) {
    const reason = requireReason(b.reason);
    const ev = this.routineEvent(b.eventId), en = this.entry(ev, b.entryId);
    if (!Array.isArray(b.changes)) throw new StoreError("changes must be a list");
    const todo: { key: string; panel: Panel; index: number; seat: number; old: string | null; value: string | null }[] = [];
    for (const c of b.changes) {
      const { panel, index } = parseSlot(c.slot, en);
      const seat = cardSeat(panel, Number(b.seat));
      if (!(Number.isInteger(seat) && seat >= 1 && seat <= ev.panels[panel].length)) throw new StoreError("no such seat");
      const key = routineSlotKey(ev.id, en.id, `${panel}${index}`, seat);
      const old = this.state.marks[key]?.value ?? null;
      const value = c.value === null || c.value === "" ? null : checkValue(ev, panel, c.value, "recorder");
      if (old !== value) todo.push({ key, panel, index, seat, old, value });
    }
    if (!todo.length) throw new StoreError("nothing changed");
    for (const t of todo) {
      if (t.value === null) delete this.state.marks[t.key];
      else this.state.marks[t.key] = { value: t.value, submissionId: randomUUID(), source: "recorder", by: sess.name, enteredAt: now(), receivedAt: now() };
    }
    const { panel, seat } = todo[0];
    const from = (t: (typeof todo)[number]) => showValue(t.old ?? (isVacant(ev, t.panel, t.seat) ? "AVG" : null));
    this.log({ who: sess.name, action: todo.some((t) => t.old) ? "correct-mark" : "enter-mark", eventId: ev.id, entryId: en.id, reason,
      detail: `${en.name}, ${PANELS[panel]}${panel === "D" ? "" : ` J${seat}`}: ${todo.map((t) => `${slotLabel(t.panel, t.index, en)} ${from(t)} -> ${showValue(t.value)}`).join("; ")}` });
    this.save();
  }

  addPenalty(sess: Session, b: { eventId: string; entryId: string; figure: number | null; points: string; reason: string }) {
    const reason = requireReason(b.reason);
    const ev = this.event(b.eventId), en = this.entry(ev, b.entryId);
    let pts: Q;
    try { pts = Q.parse(String(b.points)); } catch { throw new StoreError("penalty must be a number of points"); }
    if (pts.cmp(Q.int(0)) <= 0) throw new StoreError("penalty must be more than 0");
    const figure = b.figure === null || b.figure === undefined || (b.figure as any) === "" ? null : Number(b.figure);
    const rows = isRoutine(ev) ? (en as RoutineEntry).elements.length : ev.figures.length;
    const row = isRoutine(ev) ? "element" : "figure";
    if (figure !== null && !(Number.isInteger(figure) && figure >= 0 && figure < rows)) throw new StoreError(`no such ${row}`);
    const p: PenaltyRec = { id: randomUUID(), figure, points: pts.toFixed(1), reason, by: sess.name, at: now() };
    en.penalties.push(p);
    this.log({ who: sess.name, action: "add-penalty", eventId: ev.id, entryId: en.id, reason, detail: `${en.name}: penalty -${p.points}${figure !== null ? ` on ${row} ${figure + 1}` : ""}` });
    this.save();
  }

  removePenalty(sess: Session, b: { eventId: string; entryId: string; penaltyId: string; reason: string }) {
    const reason = requireReason(b.reason);
    const ev = this.event(b.eventId), en = this.entry(ev, b.entryId);
    const p = en.penalties.find((x) => x.id === b.penaltyId);
    if (!p) throw new StoreError("no such penalty", 404);
    en.penalties = en.penalties.filter((x) => x !== p);
    this.log({ who: sess.name, action: "remove-penalty", eventId: ev.id, entryId: en.id, reason, detail: `${en.name}: removed penalty -${p.points} (${p.reason})` });
    this.save();
  }

  setEntryStatus(sess: Session, b: { eventId: string; entryId: string; scratched?: boolean; ranked?: boolean; reason: string }) {
    const reason = requireReason(b.reason);
    const ev = this.event(b.eventId), en = this.entry(ev, b.entryId);
    const parts: string[] = [];
    if (typeof b.scratched === "boolean" && b.scratched !== en.scratched) { en.scratched = b.scratched; parts.push(b.scratched ? "scratched" : "un-scratched"); }
    if (typeof b.ranked === "boolean" && b.ranked !== en.ranked) {
      en.ranked = b.ranked; parts.push(b.ranked ? "set to rank" : "set to not rank");
      en.rankedNote = b.ranked ? undefined : reason;
    }
    if (!parts.length) throw new StoreError("nothing changed");
    this.log({ who: sess.name, action: "entry-status", eventId: ev.id, entryId: en.id, reason, detail: `${en.name} ${parts.join(", ")}` });
    this.save();
  }

  publish(sess: Session, b: { eventId: string; note?: string }) {
    const ev = this.event(b.eventId);
    const view = this.view(ev);
    if (view.problems.length) throw new StoreError(`Cannot publish: ${view.problems.join("; ")}`, 409);
    const prev = ev.versions.at(-1);
    const changes = this.state.audit.filter((a) => a.eventId === ev.id && a.seq > (prev?.auditSeq ?? 0) && a.action !== "login" && prev);
    const version = (prev?.version ?? 0) + 1;
    const rec = this.log({ who: sess.name, action: "publish", eventId: ev.id, detail: `${ev.title} published as version ${version}`, reason: b.note || undefined });
    const { versions, changedSincePublish, missingMarks, problems, ...event } = view;
    ev.versions.push({
      version, publishedAt: rec.at, publishedBy: sess.name, note: b.note || undefined, auditSeq: rec.seq,
      // A copy: later changes to the event must not reach a published version.
      sheet: structuredClone({ competition: this.state.competition, event, rules: isRoutine(ev) ? routineRules(ev).description : this.rules(ev).description, changes }),
    });
    this.save();
    return version;
  }

  // ---------- views ----------

  view(ev: ScoringEvent): EventView {
    if (isRoutine(ev)) {
      const { entries, missingMarks, problems } = viewRoutineEntries(ev, this.state.marks);
      return {
        kind: "routine", id: ev.id, title: ev.title, ruleSet: ev.ruleSet, novice: ev.novice, figures: [], judges: [], panels: ev.panels,
        entries, missingMarks, problems: ev.entries.length ? problems : ["no routines entered"], ...versionInfo(ev, entries),
      };
    }
    const rules = this.rules(ev);
    const seats = Array.from({ length: rules.judges }, (_, i) => i + 1);
    const marksOf = (en: Entry) => ev.figures.map((_, f) => seats.map((s) => this.state.marks[markKey(ev.id, en.id, f, s)]?.value ?? null));
    const complete: FiguresEntryInput[] = [];
    const incomplete: EntryView[] = [];
    const problems: string[] = [];
    let missingMarks = 0;
    for (const en of ev.entries) {
      const marks = marksOf(en);
      const missing = en.scratched ? 0 : marks.flat().filter((m) => m === null).length;
      missingMarks += missing;
      const base = { id: en.id, name: en.name, club: en.club, draw: en.draw, scratched: en.scratched, ranked: en.ranked, penalties: en.penalties.map((p) => ({ figure: p.figure ?? undefined, points: p.points, reason: p.reason })) };
      if (missing === 0) { complete.push({ ...base, marks: en.scratched ? [] : (marks as string[][]) }); continue; }
      // Partly scored: show what is in, no total or rank yet.
      incomplete.push({
        id: en.id, name: en.name, club: en.club, draw: en.draw, status: "incomplete", rank: null, rankedNote: en.rankedNote,
        figures: marks.map((fm) => {
          if (fm.some((m) => m === null)) return { marks: fm, cancelled: [], score: null };
          const { score, cancelled } = scoreFigure(fm.map((m) => Q.parse(m!)), rules);
          return { marks: fm, cancelled, score: score.toFixed(4) };
        }),
        penalties: en.penalties, penaltyTotal: sumPts(en.penalties), total: null, missing,
      });
    }
    if (!ev.entries.length) problems.push("no swimmers entered");
    if (missingMarks) problems.push(`${missingMarks} judge mark${missingMarks === 1 ? "" : "s"} missing`);
    const results = scoreEvent(complete, ev.figures, rules);
    const entries: EntryView[] = results.map((r) => {
      const en = ev.entries.find((e) => e.id === r.input.id)!;
      return {
        id: en.id, name: en.name, club: en.club, draw: en.draw, status: r.status, rank: r.rank, rankedNote: en.rankedNote,
        figures: r.figures.map((f) => ({ marks: f.marks.map((m) => m.toFixed(1)), cancelled: f.cancelled, score: f.score.toFixed(4) })),
        penalties: en.penalties, penaltyTotal: r.penaltyTotal.toFixed(1), total: r.status === "scratched" ? null : r.total.toFixed(rules.totalPlaces, rules.rounding), missing: 0,
      };
    });
    // Ranked and unranked first, then entries still being scored, then scratched.
    const scratched = entries.filter((e) => e.status === "scratched");
    const ordered = [...entries.filter((e) => e.status !== "scratched"), ...incomplete.sort((a, b) => (a.draw ?? 99) - (b.draw ?? 99)), ...scratched];
    return {
      kind: "figures", id: ev.id, title: ev.title, ruleSet: ev.ruleSet, novice: ev.novice, figures: ev.figures, judges: ev.judges,
      entries: ordered, missingMarks, problems, ...versionInfo(ev, ordered),
    };
  }

  recorderState() {
    const s = this.state;
    return {
      rev: s.rev,
      competition: s.competition,
      judges: [...new Set(s.events.flatMap(judgeNames))].sort().map((name) => ({ name, pin: s.judgePins[judgeKey(name)] ?? null })),
      events: s.events.map((ev) => this.view(ev)),
      tablets: this.tablets(),
      audit: s.audit.filter((a) => a.action !== "login").slice(-300).reverse(),
    };
  }

  tablets() {
    const cutoff = Date.now() - 60_000;
    return Object.values(this.state.sessions).filter((x) => x.role === "judge").map(({ token, ...x }) => ({ ...x, online: Date.parse(x.lastSeen) > cutoff }));
  }

  publicIndex() {
    return {
      competition: this.state.competition,
      events: this.state.events.map((ev) => ({ id: ev.id, title: ev.title, versions: ev.versions.map((v) => ({ version: v.version, publishedAt: v.publishedAt })) })),
    };
  }

  sheet(eventId: string, version?: number) {
    const ev = this.event(eventId);
    const v = version ? ev.versions.find((x) => x.version === version) : ev.versions.at(-1);
    if (!v) throw new StoreError("not published yet", 404);
    return { version: v.version, publishedAt: v.publishedAt, publishedBy: v.publishedBy, note: v.note, latestVersion: ev.versions.at(-1)!.version, ...v.sheet };
  }
}

const blankState = (): State => ({
  competition: { name: "New competition", venue: "" }, judgePins: {}, recorderPin: "1234", events: [], marks: {}, cards: {}, audit: [], sessions: {}, seq: 0, rev: 0,
});

export const judgeKey = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();

function newPin(used: Set<string>) {
  for (;;) { const p = String(randomInt(0, 10000)).padStart(4, "0"); if (!used.has(p)) return p; }
}

export function requireReason(r: unknown) {
  const s = String(r ?? "").trim();
  if (s.length < 3) throw new StoreError("give a reason (it goes in the audit trail)");
  return s;
}

const sumPts = (ps: PenaltyRec[]) => ps.reduce((a, p) => a.add(Q.parse(p.points)), Q.int(0)).toFixed(1);
const cardKey = (eventId: string, entryId: string, panel: Panel, seat: number) => `${eventId}|${entryId}|${panel}|${seat}`;
/** Everyone who needs a PIN for this event. */
export const judgeNames = (ev: ScoringEvent) => (isRoutine(ev) ? Object.values(ev.panels).flat() : ev.judges).filter(Boolean);

function versionInfo(ev: ScoringEvent, entries: EntryView[]) {
  const last = ev.versions.at(-1);
  const heading = (e: { title: string; figures?: unknown; judges?: unknown; panels?: unknown }) => [e.title, e.figures ?? [], e.judges ?? [], e.panels ?? null];
  const printed = (e: Parameters<typeof heading>[0], es: EntryView[]) => JSON.stringify([heading(e), stripForCompare(es)]);
  return {
    versions: ev.versions.map(({ sheet, auditSeq, ...v }) => v),
    changedSincePublish: !!last && printed(last.sheet.event, last.sheet.event.entries) !== printed(ev, entries),
  };
}

const byDraw = (a: Entry, b: Entry) => (a.draw ?? 999) - (b.draw ?? 999) || a.name.localeCompare(b.name);
const stripForCompare = (es: EntryView[]) => es.map((e) => [e.id, e.name, e.club, e.draw, e.status, e.rank, e.total, e.figures.map((f) => f.marks), e.routine ? [e.routine.elements, e.routine.artistic, e.routine.sync] : null, e.penaltyTotal]);

export { ScoringError };
