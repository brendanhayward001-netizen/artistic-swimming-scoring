// Builds a competition from the NAG 2026 figures test data, so the prototype can
// be tried (and checked against ISS) with real events, swimmers and judges.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyEligibility } from "../src/index.ts";
import type { Store, FiguresEvent } from "./store.ts";

export const NAG_FIGURES = fileURLToPath(new URL("../testdata/nag2026/figures.json", import.meta.url));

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
  // Novice swimmers don't rank in the matching open event (Matida in 12 & Under).
  const changes = applyEligibility(store.state.events.map((ev) => ({ id: ev.id, novice: ev.novice, entries: ev.entries })));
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
