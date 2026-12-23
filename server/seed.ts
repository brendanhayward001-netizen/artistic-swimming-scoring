// Builds a competition from the NAG 2026 test data, so the prototype can
// be tried (and checked against ISS) with real events, swimmers and judges.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyEligibility } from "../src/index.ts";
import { routineSlotKey } from "./routine-event.ts";
import type { Panel, RoutineEvent } from "./routine-event.ts";
import type { Store, FiguresEvent } from "./store.ts";

export const NAG_FIGURES = fileURLToPath(new URL("../testdata/nag2026/figures.json", import.meta.url));

export const NAG_ROUTINES = fileURLToPath(new URL("../testdata/nag2026/routines.json", import.meta.url));

export function seedNag2026(store: Store, opts: { withMarks?: boolean; eventIds?: string[] } = {}) {
  const data = JSON.parse(readFileSync(NAG_FIGURES, "utf8"));
  const picked = data.events.filter((e: any) => !opts.eventIds || opts.eventIds.includes(e.id));
  store.state.competition = { name: "NAG 2026 (re-run from ISS printouts)", venue: "Test data" };
  store.state.events = picked.map((e: any): FiguresEvent => ({
    id: e.id, title: e.title, ruleSet: e.ruleSet, novice: e.id.includes("novice"), figures: e.figures, judges: e.judges, versions: [],
    entries: e.entries.map((x: any, i: number) => ({
      id: `${e.id}-${i + 1}`, name: x.name, club: x.club ?? "", draw: x.draw ?? null, scratched: false, ranked: true, penalties: [],
    })),
  }));
  store.state.marks = {};
  store.state.cards = {};
  // Novice swimmers don't rank in the matching open event (Matida in 12 & Under).
  const changes = applyEligibility(picked.map((e: any) => store.event(e.id)).map((ev: any) => ({ id: ev.id, novice: ev.novice, entries: ev.entries })));
  for (const c of changes) {
    const en = store.event(c.eventId).entries.find((e) => e.name === c.name)!;
    en.rankedNote = c.reason;
    store.log({ who: "system", action: "entry-status", eventId: c.eventId, entryId: en.id, detail: `${c.name} set to not rank`, reason: c.reason });
  }
  // Penalties from the printouts are entered by the recorder in a live competition;
  // here they are loaded with the data.
  for (const e of picked) e.entries.forEach((x: any, i: number) => {
    for (const p of x.penalties ?? []) {
      store.event(e.id).entries[i].penalties.push({ id: `seed-${e.id}-${i}`, figure: p.figure ?? null, points: p.points, reason: p.reason ?? "From ISS printout", by: "seed", at: new Date().toISOString() });
    }
  });
  if (opts.withMarks) {
    for (const e of picked) e.entries.forEach((x: any, i: number) => x.marks.forEach((fm: string[], f: number) => fm.forEach((v, s) => {
      store.state.marks[`${e.id}|${e.id}-${i + 1}|${f}|${s + 1}`] = { value: v, submissionId: `seed-${e.id}-${i}-${f}-${s}`, source: "tablet", by: `J${s + 1} (seed)`, enteredAt: new Date().toISOString(), receivedAt: new Date().toISOString() };
    })));
  }
  store.ensureJudgePins();
  store.log({ who: "system", action: "seed", detail: `Loaded ${picked.length} NAG 2026 figures events${opts.withMarks ? " with all printed marks" : ""}` });
  store.save();
  return data;
}

/** The NAG 2026 routine events that count (not the sheet later corrected), as one card per judge. */
export function nagRoutines(): any[] {
  return JSON.parse(readFileSync(NAG_ROUTINES, "utf8")).events.filter((e: any) => !e.supersededBy);
}

/** The card each seat keyed for one routine, from the printed marks. */
export function printedCard(x: any, panel: Panel, seat: number): string[] {
  // One printed mark, 6.60, is not a quarter point. It was the cancelled high mark, so 6.50 gives the same result.
  const quarter = (m: string) => (m === "6.60" ? "6.50" : m);
  if (panel === "E") return x.elements.map((el: any) => quarter(el.marks[seat - 1]));
  if (panel === "A") return ["choreography", "performance", "transitions"].map((c) => quarter(x.artisticImpression[c][seat - 1]));
  if (panel === "S") return ["small", "obvious", "major"].map((k) => String(x.syncErrors[k][seat - 1]));
  return x.elements.map((el: any) => (el.baseMark ? "base" : "confirmed"));
}

/** Add the NAG 2026 technical and free routines after whatever is loaded. */
export function seedNag2026Routines(store: Store, opts: { withMarks?: boolean; eventIds?: string[] } = {}) {
  const picked = nagRoutines().filter((e) => !opts.eventIds || opts.eventIds.includes(e.id));
  const seats = (names: string[] = []) => names.map((n) => (n === "Judge AVERAGE" ? "" : n));
  const at = new Date().toISOString();
  for (const e of picked) {
    const ev: RoutineEvent = {
      kind: "routine", id: e.id, title: e.title, ruleSet: e.ruleSet, novice: e.id.includes("novice"),
      elementFactors: e.elementFactors, artisticFactors: e.artisticFactors, versions: [],
      panels: { E: seats(e.judges.elements), A: seats(e.judges.artisticImpression), S: seats(e.judges.synchronisation), D: seats(e.judges.difficulty) },
      entries: e.entries.map((x: any, i: number) => ({
        id: `${e.id}-${i + 1}`, name: x.name, club: x.club ?? "", draw: x.draw ?? null, scratched: !!x.scratched, ranked: x.ranked !== false,
        elements: (x.elements ?? []).map((el: any) => ({ code: el.code, dd: el.dd })),
        penalties: (x.penalties ?? []).map((p: any, k: number) => ({ id: `seed-${e.id}-${i}-${k}`, figure: p.element ?? null, points: Number(p.points).toFixed(1), reason: "From ISS printout", by: "seed", at })),
      })),
    };
    store.putRoutineEvent(ev);
    if (!opts.withMarks) continue;
    e.entries.forEach((x: any, i: number) => {
      if (x.scratched) return;
      for (const panel of ["E", "A", "S", "D"] as Panel[]) (panel === "D" ? ["panel"] : ev.panels[panel]).forEach((name, s) => {
        if (!name) return;
        const values = printedCard(x, panel, s + 1).map((v, k) => (panel === "D" && x.elements[k].baseMarkDd ? `base:${x.elements[k].baseMarkDd}` : v));
        values.forEach((value, k) => {
          store.state.marks[routineSlotKey(e.id, ev.entries[i].id, `${panel}${k}`, s + 1)] = { value, submissionId: `seed-${e.id}-${i}-${panel}${s}`, source: "tablet", by: `${name} (seed)`, enteredAt: at, receivedAt: at };
        });
      });
    });
  }
  store.ensureJudgePins();
  store.log({ who: "system", action: "seed", detail: `Loaded ${picked.length} NAG 2026 routine events${opts.withMarks ? " with all printed marks" : ""}` });
  store.save();
}
