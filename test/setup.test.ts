import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { ROUTINE_PRESETS } from "../src/index.ts";
import { Store } from "../server/store.ts";
import { createApp } from "../server/app.ts";
import { elementCode } from "../server/setup.ts";
import { NAG_FIGURES, nagRoutines } from "../server/seed.ts";
import { simulate } from "../scripts/simulate-tablets.ts";
import { simulateRoutines } from "../scripts/simulate-routines.ts";

let dir: string, base: string, store: Store, server: ReturnType<typeof createApp>, rec: string;

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const post = (path: string, body: unknown) => call("POST", `/api/recorder/${path}`, body, rec);
const ok = async (path: string, body: unknown) => { const r = await post(path, body); assert.equal(r.status, 200, r.body.error); return r.body; };
const refused = async (path: string, body: unknown, why: RegExp, status = 400) => { const r = await post(path, body); assert.match(r.body.error ?? "(accepted)", why); assert.equal(r.status, status); };
const setup = async () => (await call("GET", "/api/recorder/setup", undefined, rec)).body;
const event = async (id: string) => (await setup()).events.find((e: any) => e.id === id);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "as-setup-"));
  store = new Store(dir);
  server = createApp(store);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rec = (await call("POST", "/api/login", { role: "recorder", name: "Chief Recorder", pin: "1234" })).body.token;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

/** Type one event in, section by section, the way the screen does. */
async function enter(details: any, panel: any, entries: any[]) {
  const { id } = await ok("setup/event", details);
  let ev = await event(id);
  await ok("setup/panel", { id, stamp: ev.stamps.panel, panel });
  const { messages } = await ok("setup/entries", { id, stamp: ev.stamps.entries, entries: entries.map(({ name, club, draw }) => ({ name, club, draw })) });
  ev = await event(id);
  for (const en of ev.entries) {
    const elements = entries.find((x) => x.name === en.name).elements;
    if (elements?.length) await ok("setup/coach-card", { id, entryId: en.id, stamp: en.stamp, elements: elements.map(({ code, dd }: any) => ({ code, dd })) });
  }
  return { id, messages };
}

test("setup needs the recorder login", async () => {
  assert.equal((await call("GET", "/api/recorder/setup")).status, 401);
  assert.equal((await call("POST", "/api/recorder/setup/event", { kind: "figures", title: "x" })).status, 401);
});

test("the factors offered for new routine events are the ones used at NAG 2026", () => {
  const used = new Set<string>();
  for (const ev of nagRoutines()) {
    const same = (a: any, b: any) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]);
    const p = ROUTINE_PRESETS.find((x) => same(x.elementFactors, ev.elementFactors) && same(x.artisticFactors, ev.artisticFactors) && x.sync === !!ev.judges.synchronisation && x.acrobatics === ev.acrobatics);
    assert.ok(p, `no preset for ${ev.title}`);
    used.add(p.id);
  }
  assert.equal(used.size, ROUTINE_PRESETS.length);
});

test("NAG 2026 typed in through setup, judged on tablets and published: matches ISS", async () => {
  const seat = (names: string[] = []) => names.map((n) => (n === "Judge AVERAGE" ? "" : n));
  const messages: string[] = [];
  for (const e of JSON.parse(readFileSync(NAG_FIGURES, "utf8")).events) {
    const r = await enter({ kind: "figures", title: e.title, novice: e.novice, ruleSet: e.ruleSet, figures: e.figures }, e.judges, e.entries);
    messages.push(...r.messages);
    // Penalties and scratches are recorder work, not setup.
    for (const x of e.entries) for (const p of x.penalties ?? []) await ok("penalty", { eventId: r.id, entryId: (await event(r.id)).entries.find((n: any) => n.name === x.name).id, figure: p.figure ?? null, points: p.points, reason: "From ISS printout" });
  }
  assert.equal(messages.length, 1);
  assert.match(messages[0], /MASHANDUDZE Matida is set to not rank in Age Group 12 & Under Figures/);
  for (const e of nagRoutines()) {
    const { id } = await enter(
      { kind: "routine", title: e.title, novice: e.title.startsWith("Novice"), sync: !!e.judges.synchronisation, elementFactors: e.elementFactors, artisticFactors: e.artisticFactors, acrobatics: e.acrobatics },
      { E: seat(e.judges.elements), A: seat(e.judges.artisticImpression), S: seat(e.judges.synchronisation), D: e.judges.difficulty }, e.entries);
    const ev = await event(id);
    for (const x of e.entries) {
      const entryId = ev.entries.find((n: any) => n.name === x.name).id;
      for (const p of x.penalties ?? []) await ok("penalty", { eventId: id, entryId, figure: p.element ?? null, points: p.points, reason: "From ISS printout" });
      if (x.scratched) await ok("entry-status", { eventId: id, entryId, scratched: true, reason: "Scratched at NAG" });
    }
    assert.deepEqual((await event(id)).todo, [], e.title);
  }
  assert.deepEqual((await simulate(base, { drop: 0.2 })).mismatches, []);
  const r = await simulateRoutines(base, { drop: 0.2 });
  assert.ok(r.compared > 600, `compared ${r.compared}`);
  assert.deepEqual(r.mismatches, []);
});

test("after judging has begun, changes need a reason and can't move marks", async () => {
  const ev = (await setup()).events.find((e: any) => e.details.title === "Novice 12 & Under Figures");
  assert.equal(ev.started, true);
  const save = { id: ev.id, ...ev.details, stamp: ev.stamps.details };
  await refused("setup/event", { ...save, title: "Novice 12U" }, /give a reason/);
  await refused("setup/event", { ...save, figures: ev.details.figures.slice(1), reason: "Test" }, /can't be added or removed/);
  await refused("setup/event", { ...save, ruleSet: "figures-6-judges", reason: "Test" }, /number of judges can't change/);
  await refused("setup/event/delete", { id: ev.id }, /can't be deleted/);
  await refused("setup/entries", { id: ev.id, stamp: ev.stamps.entries, entries: ev.entries.slice(1), reason: "Test" }, /Scratch the entry/);

  // A wrong DD can be corrected: it rescores, is logged, and version 1 stays as printed.
  const total = async (v: number) => (await call("GET", `/api/public/sheet?event=${ev.id}&v=${v}`)).body.event;
  const v1 = await total(1);
  const figures = ev.details.figures.map((f: any, i: number) => (i ? f : { ...f, dd: "1,7" }));
  await ok("setup/event", { ...save, figures, reason: "DD was typed wrong" });
  assert.equal((await call("GET", "/api/recorder/state", undefined, rec)).body.events.find((e: any) => e.id === ev.id).changedSincePublish, true);
  assert.equal((await event(ev.id)).changedSincePublish, true);
  assert.deepEqual(await total(1), v1);
  await ok("publish", { eventId: ev.id });
  const v2 = (await call("GET", `/api/public/sheet?event=${ev.id}`)).body;
  assert.match(v2.changes[0].detail, /figures Ballet Leg Single 1\.6.* -> Ballet Leg Single 1\.7/);
  assert.equal(v2.event.figures[0].dd, "1.7");
  assert.notEqual(v2.event.entries[0].total, v1.entries[0].total);
});

test("a coach card that has marks can be corrected or extended, but its elements can't move", async () => {
  const ev = (await setup()).events.find((e: any) => e.details.title === "Senior WA Women Solo Technical");
  const en = ev.entries[0], card = { id: ev.id, entryId: en.id, stamp: en.stamp, reason: "Coach card misread" };
  await refused("setup/coach-card", { ...card, elements: en.elements.slice(0, 5) }, /already has marks/);
  await refused("setup/coach-card", { ...card, elements: [{ code: "HYBRID", dd: "5" }, ...en.elements] }, /added or removed at the end/);
  await refused("setup/coach-card", { ...card, elements: [...en.elements, { code: "ACRO", dd: "2" }] }, /ACRO is not used in this event/);
  await refused("setup/coach-card", { ...card, reason: "", elements: [...en.elements, { code: "TRE1b", dd: "2" }] }, /give a reason/);
  await ok("setup/coach-card", { ...card, elements: [...en.elements, { code: "tre 1B", dd: "2,1" }] });
  const view = (await call("GET", "/api/recorder/state", undefined, rec)).body.events.find((e: any) => e.id === ev.id).entries.find((e: any) => e.id === en.id);
  assert.equal(view.status, "incomplete");
  assert.deepEqual(view.routine.elements.at(-1).marks, [null, null, null, null, null]);
  assert.deepEqual([view.routine.elements.at(-1).code, view.routine.elements.at(-1).dd], ["TRE1b", "2.1"]);
  // The same screen saving again is working from an old card.
  await refused("setup/coach-card", { ...card, elements: en.elements }, /Someone else changed this/, 409);
});

test("replacing a judge logs their tablet out; correcting a spelling keeps the PIN and the login", async () => {
  const ev = (await setup()).events.find((e: any) => e.details.title === "Youth WA Figures");
  const login = (seat: number, pin: string) => call("POST", "/api/login", { role: "judge", eventId: ev.id, seat, pin });
  const lineup = async (t: string) => (await call("GET", "/api/judge/lineup", undefined, t)).status;
  const pin = store.state.judgePins["MOIRA NORDEN"];
  const moira = (await login(3, pin)).body.token, courtney = (await login(1, store.state.judgePins["COURTNEY MUSSON"])).body.token;

  await refused("setup/rename-judge", { from: "Moira NORDEN", to: "Kelly SLOLEY", reason: "Test" }, /already a judge/);
  await ok("setup/rename-judge", { from: "Moira NORDEN", to: "Moira NORDÉN", reason: "Surname misspelt" });
  assert.equal(await lineup(moira), 200);
  assert.equal(store.state.judgePins["MOIRA NORDÉN"], pin);
  assert.ok((await setup()).events.every((e: any) => !JSON.stringify(e.panel).includes("Moira NORDEN")));

  const now = await event(ev.id);
  await ok("setup/panel", { id: ev.id, stamp: now.stamps.panel, panel: ["New JUDGE", ...now.panel.slice(1)], reason: "Courtney ill" });
  assert.equal(await lineup(courtney), 401);
  assert.equal(await lineup(moira), 200);
  assert.equal((await login(1, store.state.judgePins["NEW JUDGE"])).status, 200);
});

test("wrong input is refused with nothing changed", async () => {
  const count = store.state.events.length;
  const good = { kind: "figures", title: "Checks", novice: false, ruleSet: "figures-5-judges", figures: [{ name: "Barracuda", dd: "1.8" }] };
  await refused("setup/event", { ...good, title: " " }, /enter an event title/);
  await refused("setup/event", { ...good, title: "youth wa figures" }, /already an event/);
  await refused("setup/event", { ...good, figures: [] }, /at least one figure/);
  await refused("setup/event", { ...good, figures: [{ name: "Barracuda", dd: "18" }] }, /up to 9.9/);
  await refused("setup/event", { ...good, kind: "routine", elementFactors: {}, artisticFactors: {} }, /at least one element type/);
  assert.equal(store.state.events.length, count);

  const { id } = await ok("setup/event", good);
  const { stamps, todo } = await event(id);
  assert.deepEqual(todo, ["No judge for J1, J2, J3, J4, J5", "No swimmers"]);
  await refused("publish", { eventId: id }, /no swimmers entered/, 409);
  const save = (entries: any[]) => ({ id, stamp: stamps.entries, entries });
  await refused("setup/entries", save([{ name: "A", draw: 1 }, { name: "B", draw: 1 }]), /both have draw 1/);
  await refused("setup/entries", save([{ name: "A", club: "X" }, { name: "a", club: "x" }]), /entered twice/);
  await refused("setup/entries", save([{ name: "A", draw: "first" }]), /whole number/);
  await ok("setup/event/delete", { id });
  assert.equal(store.state.events.length, count);
  for (const bad of ["", "TRE", "LIFT", "__proto__"]) assert.throws(() => elementCode(bad));
  assert.deepEqual(["tre 4B", "hyb", "acro", "cho hy", "TRE2"].map(elementCode), ["TRE4b", "HYBRID", "ACRO", "ChoHY", "TRE2"]);
});

test("difficulty needs two controllers, and an event with ACRO must say pair or team", async () => {
  const details = { kind: "routine", title: "Checks duet", sync: true, elementFactors: { ACRO: "1.1" }, artisticFactors: { choreography: "1", performance: "1", transitions: "1" } };
  await refused("setup/event", details, /pair or team/);
  const { id } = await ok("setup/event", { ...details, acrobatics: "pair" });
  const E = ["a", "b", "c", "d", "e"], A = ["f", "g", "h", "i", "j"], S = ["k", "l"];
  const seat = async (D: string[]) => { await ok("setup/panel", { id, stamp: (await event(id)).stamps.panel, panel: { E, A, S, D } }); return event(id); };
  assert.ok((await seat(["m", "", ""])).todo.includes("At least 2 difficulty controllers needed"));
  let ev = await seat(["m", "n", ""]);
  assert.deepEqual(ev.todo, ["No routines"]);
  assert.match(ev.notes[0], /1 difficulty seat empty/);
  await ok("setup/entries", { id, stamp: ev.stamps.entries, entries: [{ name: "Pair", draw: 1 }] });
  ev = await event(id);
  await ok("setup/coach-card", { id, entryId: ev.entries[0].id, stamp: ev.entries[0].stamp, elements: [{ code: "ACRO", dd: "2" }] });

  // Both controllers send their own card; two base marks give the pair base mark.
  for (const [seat, name] of [[1, "M"], [2, "N"]] as const) {
    const { body: { token } } = await call("POST", "/api/login", { role: "judge", eventId: id, panel: "D", seat, pin: store.state.judgePins[name] });
    await call("POST", "/api/judge/cards", { submissions: [{ submissionId: `d${seat}`, entryId: ev.entries[0].id, values: ["base"] }] }, token);
  }
  const view = async () => (await call("GET", "/api/recorder/state", undefined, rec)).body.events.find((e: any) => e.id === id).entries[0].routine.elements[0];
  assert.equal((await view()).awardedDd, "0.1");
  // Marks from seat 2 alone also protect the element.
  await refused("setup/coach-card", { id, entryId: ev.entries[0].id, stamp: (await event(id)).entries[0].stamp, elements: [], reason: "Test" }, /already has marks/);
  // Correcting pair to team rescores.
  ev = await event(id);
  await ok("setup/event", { id, stamp: ev.stamps.details, ...ev.details, acrobatics: "team", reason: "It is a team" });
  assert.equal((await view()).awardedDd, "0.5");
});

test("the Novice rule doesn't undo a recorder's decision on a later save", async () => {
  const twelve = (await setup()).events.find((e: any) => e.details.title === "Age Group 12 & Under Figures");
  const matida = twelve.entries.find((e: any) => e.name.includes("Matida"));
  assert.equal(matida.ranked, false);
  await ok("entry-status", { eventId: twelve.id, entryId: matida.id, ranked: true, reason: "Booklet ranks Matida" });
  await ok("setup/entries", { id: twelve.id, stamp: twelve.stamps.entries, entries: [...twelve.entries, { name: "LATE Entry", club: "", draw: 60 }], reason: "Late entry" });
  assert.equal((await event(twelve.id)).entries.find((e: any) => e.id === matida.id).ranked, true);
});

test("a new competition starts empty, and the old one is kept whole in the archive", async () => {
  const before = JSON.stringify(store.state.marks);
  await refused("setup/new-competition", { name: "Mock Gala", venue: "Pool", confirm: "yes" }, /to confirm/);
  const { folder } = await ok("setup/new-competition", { name: "Mock Gala", venue: "Pool", confirm: "New competition" });
  assert.equal(JSON.stringify(JSON.parse(readFileSync(join(folder, "state.json"), "utf8")).marks), before);
  assert.ok(existsSync(join(folder, "audit.jsonl")));
  const s = await setup();   // the recorder is still logged in
  assert.deepEqual([s.competition.name, s.events.length, s.judges.length], ["Mock Gala", 0, 0]);
  assert.ok(Object.values(store.state.sessions).every((x) => x.role === "recorder"));
  assert.equal(new Store(dir).state.competition.name, "Mock Gala");
});
