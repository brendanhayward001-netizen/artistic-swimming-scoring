// Simulates every routine panel at NAG 2026 (elements, Artistic Impression,
// synchronisation, difficulty) sending cards over a network that drops requests.
// Then the recorder fixes up what the tablets can't send, publishes each event, and
// every printed value on the sheet is compared with ISS.
//
//   node server/main.ts --data /tmp/sim --seed-nag2026        (in one terminal)
//   node scripts/simulate-routines.ts http://localhost:8080 [--drop 0.3]

import { randomUUID } from "node:crypto";
import { nagRoutines, printedCard } from "../server/seed.ts";
import type { Panel } from "../server/routine-event.ts";

export interface RoutineSimReport { tablets: number; cards: number; requests: number; dropped: number; compared: number; mismatches: string[] }

export async function simulateRoutines(base: string, opts: { drop?: number; recorderPin?: string } = {}): Promise<RoutineSimReport> {
  const drop = opts.drop ?? 0.3;
  const report: RoutineSimReport = { tablets: 0, cards: 0, requests: 0, dropped: 0, compared: 0, mismatches: [] };
  const call = async (path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${j.error}`);
    return j;
  };
  const { token: rec } = await call("/api/login", undefined, { role: "recorder", name: "Simulator", pin: opts.recorderPin ?? "1234" });
  const { judges } = await call("/api/recorder/state", rec);
  const { events } = await call("/api/setup");
  const loaded = nagRoutines().flatMap((e) => events.filter((s: any) => s.title === e.title).map((s: any) => ({ ...e, id: s.id })));

  const tablet = async (ev: any, panel: Panel, seat: number, name: string) => {
    report.tablets++;
    const { token } = await call("/api/login", undefined, { role: "judge", eventId: ev.id, panel, seat, pin: judges.find((j: any) => j.name === name).pin });
    const lineup = await call("/api/judge/lineup", token);
    const outbox = new Map<string, any>();
    const flush = async () => {
      report.requests++;
      if (Math.random() < drop / 2) { report.dropped++; return; }   // lost on the way to the server
      const { results } = await call("/api/judge/cards", token, { submissions: [...outbox].map(([submissionId, c]) => ({ submissionId, ...c })) });
      if (Math.random() < drop / 2) { report.dropped++; return; }   // server stored it, reply lost
      for (const r of results) {
        if (r.status !== "accepted") throw new Error(`card ${r.status}: ${r.message}`);
        outbox.delete(r.submissionId);
      }
    };
    for (const en of lineup.entries.filter((e: any) => !e.scratched)) {
      const src = ev.entries.find((x: any) => x.name === en.name);
      outbox.set(randomUUID(), { entryId: en.id, values: printedCard(src, panel, seat), enteredAt: new Date().toISOString() });
      report.cards++;
      await flush();
    }
    for (let tries = 0; outbox.size; tries++) {
      if (tries > 200) throw new Error("tablet could not get its cards confirmed");
      await new Promise((r) => setTimeout(r, 5));
      await flush();
    }
  };

  await Promise.all(loaded.flatMap((ev) => {
    const seats: [Panel, number, string][] = [];
    for (const [panel, key] of [["E", "elements"], ["A", "artisticImpression"], ["S", "synchronisation"]] as const) {
      (ev.judges[key] ?? []).forEach((n: string, i: number) => { if (n !== "Judge AVERAGE") seats.push([panel, i + 1, n]); });
    }
    seats.push(["D", 2, ev.judges.difficulty[1]]);   // any one of the three sends the agreed card
    return seats.map(([p, s, n]) => tablet(ev, p, s, n));
  }));

  for (const ev of loaded) {
    // The one base mark at NAG that was not the usual value is a recorder entry.
    const { entries } = (await call("/api/recorder/state", rec)).events.find((e: any) => e.id === ev.id);
    for (const x of ev.entries) {
      const changes = (x.elements ?? []).flatMap((el: any, k: number) => (el.baseMarkDd ? [{ slot: `D${k}`, value: `base:${el.baseMarkDd}` }] : []));
      if (changes.length) await call("/api/recorder/correct-card", rec, { eventId: ev.id, entryId: entries.find((e: any) => e.name === x.name).id, seat: 1, changes, reason: "As on the ISS printout" });
    }
    const { version } = await call("/api/recorder/publish", rec, { eventId: ev.id });
    const sheet = await call(`/api/public/sheet?event=${ev.id}&v=${version}`);
    for (const x of ev.entries) compare(ev.title, x, sheet.event.entries.find((e: any) => e.name === x.name));
  }

  function compare(title: string, x: any, row: any) {
    const same = (what: string, ours: unknown, printed: unknown) => {
      report.compared++;
      if (ours !== printed) report.mismatches.push(`${title}, ${x.name}, ${what}: ${ours}, ISS ${printed}`);
    };
    if (x.scratched) return same("status", row.status, "scratched");
    const p = x.printed, r = row.routine;
    same("rank", row.rank, x.rank);
    same("total", row.total, p.total);
    p.elementScores.forEach((s: string, i: number) => same(`element ${i + 1}`, r.elements[i].score, s));
    same("elements total", r.elementsTotal, p.elementsTotal);
    same("awarded DD", r.awardedDd, p.awardedDd);
    same("declared DD", r.declaredDd, p.declaredDd);
    for (const a of r.artistic) same(a.component, a.score, p.artisticScores[a.component]);
    same("artistic total", r.artisticTotal, p.artisticTotal);
    if (p.syncScores) {
      for (const k of r.sync) same(`sync ${k.error}`, k.score, p.syncScores[k.error]);
      same("sync deduction", r.syncDeduction, p.syncDeduction);
    }
  }
  return report;
}

if (import.meta.main) {
  const i = process.argv.indexOf("--drop");
  const r = await simulateRoutines(process.argv[2] ?? "http://localhost:8080", { drop: i > 0 ? Number(process.argv[i + 1]) : 0.3 });
  console.log(`${r.tablets} simulated tablets sent ${r.cards} cards in ${r.requests} requests (${r.dropped} dropped by the fake network).`);
  console.log(r.mismatches.length ? `MISMATCHES:\n  ${r.mismatches.join("\n  ")}` : `All ${r.compared} published values match the ISS printouts.`);
  process.exit(r.mismatches.length ? 1 : 0);
}
