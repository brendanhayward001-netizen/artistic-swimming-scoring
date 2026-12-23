import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ROUTINE_RULE_SETS, fillMissingMarks, scoreRoutine, scoreRoutineEvent, ScoringError } from "../src/index.ts";
import type { RoutineEntryInput, RoutineEventConfig } from "../src/index.ts";
import { compareWithPrinted, rulesForEvent } from "./nag2026-routines.ts";

const data = JSON.parse(readFileSync(fileURLToPath(new URL("../testdata/nag2026/routines.json", import.meta.url)), "utf8"));
const rules = ROUTINE_RULE_SETS["routines-wa-5-judges"];
const nagEvent = (id: string) => data.events.find((e: { id: string }) => e.id === id);

for (const ev of data.events) {
  test(`NAG 2026: ${ev.title} matches ISS on every printed value`, () => {
    for (const r of scoreRoutineEvent(ev.entries, ev, rulesForEvent(ev))) {
      for (const v of compareWithPrinted(r)) assert.equal(v.ours, v.printed, `${r.input.name}: ${v.what}`);
    }
  });
}

test("a missing judge is the average of the others to the nearest quarter (every 'Judge AVERAGE' mark at NAG 2026)", () => {
  let checked = 0;
  for (const ev of data.events) {
    const check = (marks: string[], seat: number, what: string) => {
      const { marks: filled } = fillMissingMarks(marks.map((m, i) => (i === seat ? null : m)), rulesForEvent({ ...ev, markStep: undefined }));
      assert.equal(filled[seat].toFixed(2), marks[seat], what);
      checked++;
    };
    const elementSeat = ev.judges.elements.indexOf("Judge AVERAGE");
    const artisticSeat = ev.judges.artisticImpression.indexOf("Judge AVERAGE");
    for (const e of ev.entries.filter((x: RoutineEntryInput) => !x.scratched)) {
      if (elementSeat >= 0) e.elements.forEach((el: { marks: string[] }, i: number) => check(el.marks, elementSeat, `${e.name} element ${i + 1}`));
      // The invalid 6.60 cannot be averaged under the quarter-point rule.
      if (artisticSeat >= 0) for (const [c, m] of Object.entries<string[]>(e.artisticImpression)) if (!m.includes("6.60")) check(m, artisticSeat, `${e.name} ${c}`);
    }
  }
  assert.equal(checked, 39);
});

test("marks that are not quarter points are rejected (they caused the senior tech solo correction)", () => {
  const ev = nagEvent("rtn-senior-wa-women-solo-technical-before-correction");
  assert.throws(() => scoreRoutineEvent(ev.entries, ev, rules), ScoringError);
});

const event: RoutineEventConfig = {
  elementFactors: { HYBRID: "1.0" },
  artisticFactors: { choreography: "1.0", performance: "1.0", transitions: "1.0" },
};
const five = (m: string) => [m, m, m, m, m];
const routine = (name: string, hybrid: string, dd: string, choreography: string, performance: string, extra: Partial<RoutineEntryInput> = {}): RoutineEntryInput => ({
  name,
  elements: [{ code: "HYBRID", dd, marks: five(hybrid) }],
  artisticImpression: { choreography: five(choreography), performance: five(performance), transitions: five("5") },
  ...extra,
});
const places = (entries: RoutineEntryInput[]) => scoreRoutineEvent(entries, event, rules).map((r) => [r.input.name, r.rank]);

test("sync deductions stop at the elements score, penalties do not", () => {
  const errors = { small: [0, 0], obvious: [0, 0], major: [9, 9] };
  const s = scoreRoutine(routine("x", "5", "2", "5", "5", { syncErrors: errors, penalties: [{ points: "8.0" }] }), event, rules);
  assert.equal(s.elementsTotal.toFixed(4), "10.0000");
  assert.equal(s.syncDeduction.toFixed(4), "10.0000");
  assert.equal(s.totalExact.toFixed(4), "37.0000");
});

test("a failed acrobatic gets base mark 0.1 in a duet (pair) and 0.5 in a team", () => {
  const entry = routine("x", "5", "2", "5", "5", { elements: [{ code: "ACRO", dd: "1.5", baseMark: true, marks: five("5") }] });
  const awarded = (acrobatics?: "pair" | "team") => scoreRoutine(entry, { ...event, elementFactors: { ACRO: "1.0" }, acrobatics }, rules).awardedDd.toFixed(3);
  assert.equal(awarded("pair"), "0.100");
  assert.equal(awarded("team"), "0.500");
  assert.throws(() => awarded(), ScoringError);
});

test("penalties cannot take a routine below 0", () => {
  assert.equal(scoreRoutine(routine("x", "1", "1", "0", "0", { penalties: [{ points: "50" }] }), event, rules).totalExact.toFixed(4), "0.0000");
});

test("equal totals: higher elements score first, then choreography, then difficulty, then a shared rank", () => {
  // All total 55.
  assert.deepEqual(places([routine("ai", "5", "2", "5", "5"), routine("elements", "5", "5", "5", "0")]), [["elements", 1], ["ai", 2]]);
  assert.deepEqual(places([routine("perf", "5", "2", "4", "6"), routine("choreo", "5", "2", "6", "4")]), [["choreo", 1], ["perf", 2]]);
  assert.deepEqual(places([routine("easy", "5", "2", "5", "5"), routine("hard", "2.5", "4", "5", "5")]), [["hard", 1], ["easy", 2]]);
  assert.deepEqual(places([routine("a", "5", "2", "5", "5"), routine("b", "5", "2", "5", "5"), routine("c", "4", "2", "5", "5")]), [["a", 1], ["b", 1], ["c", 3]]);
});

test("unranked routines are scored without a place; scratched ones are listed last", () => {
  const res = scoreRoutineEvent([{ name: "scr", scratched: true }, routine("guest", "9", "2", "5", "5", { ranked: false }), routine("a", "5", "2", "5", "5")], event, rules);
  assert.deepEqual(res.map((r) => [r.input.name, r.rank, r.status]), [["a", 1, "ranked"], ["guest", null, "unranked"], ["scr", null, "scratched"]]);
});

test("bad input is refused: wrong panel size, unknown element, element without a factor, sync counts", () => {
  const bad = (change: Partial<RoutineEntryInput>) => assert.throws(() => scoreRoutine(routine("x", "5", "2", "5", "5", change), event, rules), ScoringError);
  bad({ elements: [{ code: "HYBRID", dd: "2", marks: ["5", "5", "5", "5"] }] });
  bad({ elements: [{ code: "HYBIRD", dd: "2", marks: five("5") }] });
  bad({ elements: [{ code: "TRE1a", dd: "2", marks: five("5") }] });
  bad({ elements: [{ code: "HYBRID", dd: "2", marks: [null, null, null, null, null] }] });
  bad({ syncErrors: { small: [1], obvious: [0, 0], major: [0, 0] } });
  bad({ syncErrors: { small: [1.5, 0], obvious: [0, 0], major: [0, 0] } });
});
