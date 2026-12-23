import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Store } from "../server/store.ts";
import { createApp } from "../server/app.ts";
import { seedNag2026, seedNag2026Routines } from "../server/seed.ts";
import { simulateRoutines } from "../scripts/simulate-routines.ts";

let dir: string, base: string, store: Store, server: ReturnType<typeof createApp>, rec: string;
const SOLO = "rtn-senior-wa-women-solo-technical", XERA = `${SOLO}-1`, SKYE = `${SOLO}-2`;

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const recorder = (path: string, body: unknown) => call("POST", `/api/recorder/${path}`, body, rec);
const login = async (eventId: string, panel: string, seat: number) => {
  const ev: any = store.event(eventId);
  const pin = store.state.judgePins[ev.panels[panel][seat - 1].toUpperCase()];
  return (await call("POST", "/api/login", { role: "judge", eventId, panel, seat, pin })).body.token as string;
};
const send = async (token: string, entryId: string, values: string[], submissionId = crypto.randomUUID()) =>
  (await call("POST", "/api/judge/cards", { submissions: [{ submissionId, entryId, values }] }, token)).body.results[0];
const state = async (eventId: string) => (await call("GET", "/api/recorder/state", undefined, rec)).body.events.find((e: any) => e.id === eventId);
const entry = async (eventId: string, id: string) => (await state(eventId)).entries.find((e: any) => e.id === id);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "as-routines-"));
  store = new Store(dir);
  seedNag2026(store);
  seedNag2026Routines(store);
  server = createApp(store);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rec = (await call("POST", "/api/login", { role: "recorder", name: "Chief Recorder", pin: "1234" })).body.token;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

test("incomplete or invalid cards are refused whole", async () => {
  const t = await login(SOLO, "E", 1);
  for (const values of [["6.75"], ["6.75", "7.25", "6.5", "6.75", "7", "6.3"], ["6.75", "7.25", "6.5", "6.75", "7", "AVG"], ["6.75", "7.25", "6.5", "6.75", "7", "10.25"]]) {
    assert.equal((await send(t, XERA, values)).status, "rejected", values.join());
  }
  const d = await login(SOLO, "D", 1);
  assert.equal((await send(d, XERA, ["absent", ...Array(5).fill("confirmed")])).status, "rejected", "only the recorder marks a controller absent");
  assert.equal((await entry(SOLO, XERA)).missing, 5 * 6 + 5 * 3 + 3 * 6);
  assert.equal((await recorder("publish", { eventId: SOLO })).status, 409);
});

test("a seat needs its own judge's PIN; figures and routine calls don't mix", async () => {
  const pin = store.state.judgePins["LUCILLE PEQUENO"];
  assert.equal((await call("POST", "/api/login", { role: "judge", eventId: SOLO, panel: "E", seat: 1, pin })).status, 401);
  assert.equal((await call("POST", "/api/login", { role: "judge", eventId: SOLO, panel: "S", seat: 1, pin })).status, 400, "solos have no sync panel");
  const vacant = await call("POST", "/api/login", { role: "judge", eventId: "rtn-junior-wa-women-solo-technical", panel: "A", seat: 4, pin });
  assert.match(vacant.body.error, /no judge is assigned/);
  const t = await login(SOLO, "E", 2);
  assert.equal((await call("POST", "/api/judge/marks", { submissions: [] }, t)).status, 400);
});

test("a recorder entry made while the tablet was offline is kept, and the difference logged", async () => {
  const card = { eventId: SOLO, entryId: SKYE, seat: 3 };
  assert.equal((await recorder("correct-card", { ...card, changes: [{ slot: "A0", value: "6.25" }], reason: "" })).status, 400);
  // One bad value: nothing on the card changes.
  assert.equal((await recorder("correct-card", { ...card, changes: [{ slot: "A0", value: "6.25" }, { slot: "A1", value: "6.3" }], reason: "Paper card" })).status, 400);
  assert.equal((await entry(SOLO, SKYE)).routine.artistic[0].marks[2], null);
  assert.equal((await recorder("correct-card", { ...card, changes: [{ slot: "A0", value: "6.25" }], reason: "Paper card" })).status, 200);
  const t = await login(SOLO, "A", 3);
  assert.equal((await send(t, SKYE, ["6.50", "5.75", "7.00"])).status, "accepted");
  const lineup = (await call("GET", "/api/judge/lineup", undefined, t)).body;
  assert.deepEqual(lineup.cards[SKYE].values, ["6.25", "5.75", "7.00"]);
  assert.match(lineup.cards[SKYE].note, /choreography: 6\.25 kept, tablet sent 6\.50/);
  assert.ok(store.state.audit.some((a) => a.action === "late-card" && a.entryId === SKYE));
  // Clean slate for the full run below.
  store.state.cards = {};
  store.state.marks = {};
});

test("every NAG 2026 routine panel over a flaky network: published sheets match ISS on every value", async () => {
  const r = await simulateRoutines(base, { drop: 0.4 });
  assert.ok(r.dropped > 0);
  assert.ok(r.compared > 600, `compared ${r.compared}`);
  assert.deepEqual(r.mismatches, []);
});

test("each controller has their own card, final once sent", async () => {
  // In the replay controller 1 was outvoted on element 1, which printed as a base mark.
  const el = (await entry(SOLO, XERA)).routine.elements[0];
  assert.deepEqual(el.votes, ["confirmed", "base", "base"]);
  assert.equal(el.decision, "base");
  const third = await login(SOLO, "D", 3);
  const lineup = (await call("GET", "/api/judge/lineup", undefined, third)).body;
  assert.equal(lineup.cards[XERA].values[0], "base");
  assert.equal((await send(third, XERA, Array(6).fill("confirmed"))).status, "conflict");
  const e1 = await login(SOLO, "E", 1);
  assert.equal((await send(e1, XERA, Array(6).fill("9.00"))).status, "conflict");
});

test("one controller out of three is not enough for a base mark", async () => {
  assert.equal((await recorder("correct-card", { eventId: SOLO, entryId: XERA, seat: 2, changes: [{ slot: "D0", value: "confirmed" }], reason: "Keyed the wrong element" })).status, 200);
  assert.equal((await state(SOLO)).changedSincePublish, true);
  const e = await entry(SOLO, XERA);
  assert.deepEqual([e.routine.elements[0].votes, e.routine.elements[0].decision], [["confirmed", "confirmed", "base"], "confirmed"]);
  // TRE1a: middle three of 6.75 7.75 5.75 5.75 6.00, x 2.7 = 16.65.
  assert.equal(e.total, "190.7033");
  await recorder("publish", { eventId: SOLO });
  const sheet = (await call("GET", `/api/public/sheet?event=${SOLO}`)).body;
  assert.equal(sheet.version, 2);
  assert.match(sheet.changes[0].detail, /Difficulty 2: element 1 \(TRE1a\) base mark -> confirmed/);
  assert.equal((await call("GET", `/api/public/sheet?event=${SOLO}&v=1`)).body.event.entries[0].total, "174.0533");
});

test("a missing controller: the other two must agree; with one left the event can't be published", async () => {
  const vote = (seat: number, value: string | null) => recorder("correct-card", { eventId: SOLO, entryId: XERA, seat, changes: [{ slot: "D0", value }], reason: "Controller missing" });
  const first = async () => (await entry(SOLO, XERA)).routine.elements[0].decision;
  await vote(1, null);
  assert.equal(await first(), null, "no decision until every controller is in");
  await vote(1, "absent");
  assert.equal(await first(), "confirmed", "one base mark, one confirmed");
  await vote(2, "base");
  assert.equal(await first(), "base");
  await vote(2, "absent");
  assert.match((await state(SOLO)).problems.join(), /at least 2 difficulty controllers/);
  assert.equal((await recorder("publish", { eventId: SOLO })).status, 409);
  await vote(1, "confirmed"); await vote(2, "confirmed");
});

test("a judge who drops out is replaced by the average of the others", async () => {
  const changes = [0, 1, 2].map((i) => ({ slot: `A${i}`, value: "AVG" }));
  assert.equal((await recorder("correct-card", { eventId: SOLO, entryId: SKYE, seat: 1, changes, reason: "J1 taken ill" })).status, 200);
  const a = (await entry(SOLO, SKYE)).routine.artistic[0];
  // 7.25 6.50 6.25 6.25 average 6.5625, to the nearest quarter 6.50.
  assert.equal(a.marks[0], "6.50");
  assert.deepEqual(a.filled, [0]);
});

test("a penalty must be against an element the routine has, and a scratch keeps the routine listed", async () => {
  const p = { eventId: SOLO, entryId: SKYE, points: "2", reason: "Time limit" };
  assert.equal((await recorder("penalty", { ...p, figure: 9 })).status, 400);
  const before = Number((await entry(SOLO, SKYE)).total);
  assert.equal((await recorder("penalty", { ...p, figure: 1 })).status, 200);
  assert.equal(Number((await entry(SOLO, SKYE)).total).toFixed(4), (before - 2).toFixed(4));
  await recorder("entry-status", { eventId: SOLO, entryId: SKYE, scratched: true, reason: "Withdrawn" });
  const rows = (await state(SOLO)).entries.map((e: any) => [e.id, e.status, e.rank]);
  assert.deepEqual(rows, [[XERA, "ranked", 1], [SKYE, "scratched", null]]);
});

test("server restart keeps cards and versions", () => {
  const again = new Store(dir);
  assert.equal(again.event(SOLO).versions.length, 2);
  assert.ok(Object.keys(again.state.cards).length > 200);
});
