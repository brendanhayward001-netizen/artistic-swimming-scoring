import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RULE_SETS, scoreEvent, scoreFigure, Q, ScoringError } from "../src/index.ts";

const data = JSON.parse(readFileSync(fileURLToPath(new URL("../testdata/nag2026/figures.json", import.meta.url)), "utf8"));

for (const ev of data.events) {
  test(`NAG 2026: ${ev.title} matches ISS to 4 decimals`, () => {
    const results = scoreEvent(ev.entries, ev.figures, RULE_SETS[ev.ruleSet]);
    for (const r of results) {
      const p = r.input.printed;
      assert.deepEqual(r.figures.map((f) => f.score.toFixed(4)), p.figureScores, `${r.input.name} figure scores`);
      assert.equal(r.total.toFixed(4), p.total, `${r.input.name} total`);
      if (r.input.ranked === false) assert.equal(r.rank, null, `${r.input.name} should not rank`);
      else if (r.input.rank != null) assert.equal(r.rank, r.input.rank, `${r.input.name} rank`);
    }
  });
}

test("trim cancels one highest and one lowest mark", () => {
  const { score, cancelled } = scoreFigure(["4.1", "4.7", "4.6", "4.6", "4.6"].map(Q.parse), RULE_SETS["figures-5-judges"]);
  assert.equal(score.toFixed(4), "4.6000");
  assert.deepEqual(cancelled, [0, 1]);
});

test("rejects wrong number of marks and out-of-range marks", () => {
  const r = RULE_SETS["figures-5-judges"];
  assert.throws(() => scoreFigure(["4.0", "4.0", "4.0", "4.0"].map(Q.parse), r), ScoringError);
  assert.throws(() => scoreFigure(["4.0", "4.0", "4.0", "4.0", "10.1"].map(Q.parse), r), ScoringError);
  assert.throws(() => scoreFigure(["4.0", "4.0", "4.0", "4.0", "4.05"].map(Q.parse), r), ScoringError);
});

test("scratched entries stay listed without a rank", () => {
  const ev = data.events[0];
  const entries = [...ev.entries, { name: "SCRATCHED Swimmer", marks: [], scratched: true }];
  const results = scoreEvent(entries, ev.figures, RULE_SETS[ev.ruleSet]);
  const s = results.find((r) => r.input.name === "SCRATCHED Swimmer");
  assert.ok(s);
  assert.equal(s.rank, null);
  assert.equal(results.at(-1), s);
});

test("equal totals share a rank", () => {
  const figs = [{ name: "A", dd: "2.0" }];
  const m = [["5.0", "5.0", "5.0", "5.0", "5.0"]];
  const res = scoreEvent([{ name: "x", marks: m }, { name: "y", marks: m }, { name: "z", marks: [["4.0", "4.0", "4.0", "4.0", "4.0"]] }], figs, RULE_SETS["figures-5-judges"]);
  assert.deepEqual(res.map((r) => r.rank), [1, 1, 3]);
});

test("ISS does not round figure scores before weighting (rounding there breaks 7 NAG totals)", () => {
  const rules = { ...RULE_SETS["figures-5-judges"], figureScorePlaces: 4 };
  const ev = data.events[0];
  const [first] = scoreEvent(ev.entries, ev.figures, rules);
  assert.notEqual(first.total.toFixed(4), first.input.printed.total);
});

test("unranked swimmer is scored but takes no place and does not push others down", () => {
  const figs = [{ name: "A", dd: "2.0" }];
  const mk = (v: string) => [[v, v, v, v, v]];
  const res = scoreEvent([
    { name: "guest", marks: mk("6.0"), ranked: false },
    { name: "a", marks: mk("5.0") },
    { name: "b", marks: mk("4.0") },
  ], figs, RULE_SETS["figures-5-judges"]);
  assert.deepEqual(res.map((r) => [r.input.name, r.rank, r.status]), [["a", 1, "ranked"], ["b", 2, "ranked"], ["guest", null, "unranked"]]);
  assert.equal(res[2].total.toFixed(4), "60.0000");
});

test("eligibility: Novice swimmer is unranked in the open 12 & Under event (NAG 2026, Matida)", async () => {
  const { applyEligibility } = await import("../src/eligibility.ts");
  const events = structuredClone(data.events);
  for (const ev of events) for (const e of ev.entries) delete e.ranked; // start from raw entries
  const changes = applyEligibility(events);
  assert.deepEqual(changes.map((c) => [c.eventId, c.name]), [["fig-12u", "MASHANDUDZE Matida"]]);
  const res = scoreEvent(events[2].entries, events[2].figures, RULE_SETS["figures-5-judges"]);
  assert.deepEqual(res.map((r) => r.rank), [1, 2, 3, null]);
  // and she still ranks 1st in Novice 12U
  assert.equal(scoreEvent(events[0].entries, events[0].figures, RULE_SETS["figures-5-judges"])[0].rank, 1);
});

test("penalties cannot take a total below 0", () => {
  const res = scoreEvent([{ name: "x", marks: [["0.1", "0.1", "0.1", "0.1", "0.1"]], penalties: [{ points: "2.0" }] }], [{ name: "A", dd: "2.0" }], RULE_SETS["figures-5-judges"]);
  assert.equal(res[0].total.toFixed(4), "0.0000");
});
