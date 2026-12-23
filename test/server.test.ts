import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Store } from "../server/store.ts";
import { createApp } from "../server/app.ts";
import { seedNag2026 } from "../server/seed.ts";
import { simulate } from "../scripts/simulate-tablets.ts";

let dir: string, base: string, server: ReturnType<typeof createApp>;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "as-scoring-"));
  const store = new Store(dir);
  seedNag2026(store);
  server = createApp(store);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

/** A judge's own PIN, as the recorder screen shows it. */
const pinFor = async (eventId: string, seat: number) => {
  const { body: { token } } = await call("POST", "/api/login", { role: "recorder", name: "Test", pin: "1234" });
  const st = (await call("GET", "/api/recorder/state", undefined, token)).body;
  const name = st.events.find((e: any) => e.id === eventId).judges[seat - 1];
  return st.judges.find((j: any) => j.name === name).pin as string;
};

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};

test("bad marks are rejected", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "judge", eventId: "fig-novice-12u", seat: 1, pin: await pinFor("fig-novice-12u", 1) });
  const r = await call("POST", "/api/judge/marks", { submissions: [{ submissionId: "x1", entryId: "nope", figure: 0, value: "5.0" }, { submissionId: "x2", entryId: "fig-novice-12u-1", figure: 0, value: "10.5" }, { submissionId: "x3", entryId: "fig-novice-12u-1", figure: 4, value: "5.0" }] }, token);
  assert.deepEqual(r.body.results.map((x: any) => x.status), ["rejected", "rejected", "rejected"]);
  // Each judge has their own PIN: J2's PIN does not open J1's seat.
  const wrongPin = await call("POST", "/api/login", { role: "judge", eventId: "fig-novice-12u", seat: 1, pin: await pinFor("fig-novice-12u", 2) });
  assert.equal(wrongPin.status, 401);
  assert.match(wrongPin.body.error, /wrong PIN for Moira NORDEN/);
});

test("cannot publish while marks are missing", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "recorder", name: "Test", pin: "1234" });
  const r = await call("POST", "/api/recorder/publish", { eventId: "fig-youth" }, token);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /missing/);
});

test("21 tablets (one per judge seat) over a flaky network: every mark lands once, published sheets match ISS", async () => {
  const report = await simulate(base, { drop: 0.4 });
  assert.ok(report.tablets === 21, `tablets ${report.tablets}`);
  assert.ok(report.dropped > 0, "the fake network should have dropped some requests");
  assert.deepEqual(report.mismatches, []);
});

test("a judge cannot overwrite a confirmed mark; resending the same submission is fine", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "judge", eventId: "fig-novice-12u", seat: 1, pin: await pinFor("fig-novice-12u", 1) });
  const lineup = (await call("GET", "/api/judge/lineup", undefined, token)).body;
  const en = lineup.entries[0];
  const mine = lineup.myMarks[`0|${en.id}`];
  const again = await call("POST", "/api/judge/marks", { submissions: [{ submissionId: mine.submissionId, entryId: en.id, figure: 0, value: mine.value }] }, token);
  assert.equal(again.body.results[0].status, "accepted");
  const change = await call("POST", "/api/judge/marks", { submissions: [{ submissionId: "new-id", entryId: en.id, figure: 0, value: "9.9" }] }, token);
  assert.equal(change.body.results[0].status, "conflict");
});

test("recorder correction needs a reason, is logged, and republishing makes version 2 listing the change", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "recorder", name: "Chief Recorder", pin: "1234" });
  const entryId = "fig-novice-12u-3"; // HAYWARD Emily
  const noReason = await call("POST", "/api/recorder/correct", { eventId: "fig-novice-12u", entryId, figure: 1, seat: 2, value: "3.1", reason: "" }, token);
  assert.equal(noReason.status, 400);
  const ok = await call("POST", "/api/recorder/correct", { eventId: "fig-novice-12u", entryId, figure: 1, seat: 2, value: "3.1", reason: "Judge 2 keyed 2.9, scoresheet says 3.1" }, token);
  assert.equal(ok.status, 200);
  const state = (await call("GET", "/api/recorder/state", undefined, token)).body;
  const ev = state.events.find((e: any) => e.id === "fig-novice-12u");
  assert.equal(ev.changedSincePublish, true);
  const pub = await call("POST", "/api/recorder/publish", { eventId: "fig-novice-12u", note: "Corrected J2 mark" }, token);
  assert.equal(pub.body.version, 2);
  const sheet = (await call("GET", "/api/public/sheet?event=fig-novice-12u")).body;
  assert.equal(sheet.version, 2);
  assert.equal(sheet.changes.length, 1);
  assert.match(sheet.changes[0].detail, /J2: 2\.9 -> 3\.1/);
  assert.equal(sheet.changes[0].who, "Chief Recorder");
  // Version 1 is still there, unchanged.
  const v1 = (await call("GET", "/api/public/sheet?event=fig-novice-12u&v=1")).body;
  assert.equal(v1.event.entries.find((e: any) => e.id === entryId).total, "36.8209");
  // The audit log on disk has it too.
  const lines = readFileSync(join(dir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.action === "correct-mark" && l.reason.includes("scoresheet")));
});

test("scratched entries stay on the sheet, unranked, and don't move others", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "recorder", name: "Chief Recorder", pin: "1234" });
  // LEO Leyla (1st) scratched: her marks are ignored, the others move up, she is still listed.
  const r = await call("POST", "/api/recorder/entry-status", { eventId: "fig-novice-13o", entryId: "fig-novice-13o-1", scratched: true, reason: "Did not swim (test)" }, token);
  assert.equal(r.status, 200);
  const pub = await call("POST", "/api/recorder/publish", { eventId: "fig-novice-13o" }, token);
  assert.equal(pub.body.version, 2);
  const sheet = (await call("GET", "/api/public/sheet?event=fig-novice-13o")).body;
  const rows = sheet.event.entries.map((e: any) => [e.name, e.status, e.rank, e.total]);
  assert.deepEqual(rows, [
    ["JACOBS Karlien", "ranked", 1, "42.6617"],
    ["FISHER Imogen", "ranked", 2, "42.0000"],
    ["LEO Leyla", "scratched", null, null],
  ]);
  // Scratched swimmers can't be sent marks from a tablet.
  const { body: { token: jt } } = await call("POST", "/api/login", { role: "judge", eventId: "fig-novice-13o", seat: 1, pin: await pinFor("fig-novice-13o", 1) });
  const lineup = (await call("GET", "/api/judge/lineup", undefined, jt)).body;
  assert.equal(lineup.entries.find((e: any) => e.name === "LEO Leyla").scratched, true);
});

test("judges keep one PIN across events; a reset issues a new one, logs it and logs out their tablets", async () => {
  const { body: { token } } = await call("POST", "/api/login", { role: "recorder", name: "Chief Recorder", pin: "1234" });
  const st = (await call("GET", "/api/recorder/state", undefined, token)).body;
  const pins = st.judges.map((j: any) => j.pin);
  assert.equal(st.judges.length, 6); // 6 different judges across the 4 NAG events
  assert.equal(new Set(pins).size, pins.length, "PINs are unique");
  // Moira NORDEN is J1 in Novice 12U and J5 in Age Group 12U: same PIN.
  assert.equal(await pinFor("fig-novice-12u", 1), await pinFor("fig-12u", 5));

  const old = await pinFor("fig-12u", 5);
  const judge = await call("POST", "/api/login", { role: "judge", eventId: "fig-12u", seat: 5, pin: old });
  assert.equal(judge.status, 200);
  const noReason = await call("POST", "/api/recorder/reset-pin", { judge: "Moira NORDEN", reason: "" }, token);
  assert.equal(noReason.status, 400);
  const reset = await call("POST", "/api/recorder/reset-pin", { judge: "Moira NORDEN", reason: "Judge forgot PIN" }, token);
  assert.equal(reset.status, 200);
  const fresh = await pinFor("fig-12u", 5);
  assert.notEqual(fresh, old);
  assert.equal((await call("GET", "/api/judge/lineup", undefined, judge.body.token)).status, 401, "old tablet session ends");
  assert.equal((await call("POST", "/api/login", { role: "judge", eventId: "fig-12u", seat: 5, pin: old })).status, 401);
  assert.equal((await call("POST", "/api/login", { role: "judge", eventId: "fig-12u", seat: 5, pin: fresh })).status, 200);
  const audit = (await call("GET", "/api/recorder/state", undefined, token)).body.audit;
  const rec = audit.find((a: any) => a.action === "reset-pin");
  assert.equal(rec.reason, "Judge forgot PIN");
  assert.ok(!rec.detail.includes(fresh), "the PIN itself is not written to the audit trail");
});

test("server restart keeps everything", () => {
  const again = new Store(dir);
  assert.equal(again.state.events.find((e) => e.id === "fig-novice-12u")!.versions.length, 2);
});
