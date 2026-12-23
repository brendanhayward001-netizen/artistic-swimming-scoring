// Simulates a room of judge tablets scoring the NAG 2026 figures events against a
// running server, with a flaky network: requests are dropped before or after the
// server sees them, and every tablet keeps retrying its unconfirmed marks, the
// same way the real tablet app does. Then publishes each event as the recorder and
// checks every total on the results sheet against the ISS printout.
//
//   node server/main.ts --data /tmp/sim --seed-nag2026        (in one terminal)
//   node scripts/simulate-tablets.ts http://localhost:8080 [--drop 0.3]

import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { NAG_FIGURES } from "../server/seed.ts";

export interface SimReport { tablets: number; marks: number; requests: number; dropped: number; mismatches: string[]; versions: Record<string, number> }

export async function simulate(base: string, opts: { drop?: number; recorderPin?: string } = {}): Promise<SimReport> {
  const drop = opts.drop ?? 0.3;
  const data = JSON.parse(readFileSync(NAG_FIGURES, "utf8"));
  const setup = await (await fetch(`${base}/api/setup`)).json();
  // A competition typed in on the setup screen has its own ids: match events by title.
  data.events = data.events.flatMap((ev: any) => setup.events.filter((e: any) => e.title === ev.title).map((e: any) => ({ ...ev, id: e.id })));
  const report: SimReport = { tablets: 0, marks: 0, requests: 0, dropped: 0, mismatches: [], versions: {} };

  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${j.error}`);
    return j;
  };

  // The recorder screen shows each judge's PIN; the simulated judges read theirs there.
  const { token: rec } = await post("/api/login", { role: "recorder", name: "Simulator", pin: opts.recorderPin ?? "1234" });
  const recState = await (await fetch(`${base}/api/recorder/state`, { headers: { authorization: `Bearer ${rec}` } })).json();
  const pinOf = (name: string) => recState.judges.find((j: any) => j.name === name)?.pin;

  const tablets: Promise<void>[] = [];
  for (const ev of data.events) {
    const sev = setup.events.find((e: any) => e.id === ev.id);
    if (!sev) continue;
    // One panel judges every figure: one tablet per seat, working through figure 1, then 2, ...
    for (let seat = 1; seat <= sev.seats; seat++) {
        report.tablets++;
        tablets.push((async () => {
          const { token } = await post("/api/login", { role: "judge", eventId: ev.id, seat, pin: pinOf(sev.judges[seat - 1]) });
          const lineup = await (await fetch(`${base}/api/judge/lineup`, { headers: { authorization: `Bearer ${token}` } })).json();
          // Outbox: each mark gets its id once, when the judge enters it, and keeps it across retries.
          const outbox = new Map<string, any>();
          for (let f = 0; f < ev.figures.length; f++) for (const en of lineup.entries) {
            const src = ev.entries.find((x: any) => x.name === en.name);
            outbox.set(randomUUID(), { entryId: en.id, figure: f, value: src.marks[f][seat - 1], enteredAt: new Date().toISOString() });
            report.marks++;
            // Send whatever is unconfirmed after each new mark, like the tablet does.
            await flush(outbox, token);
          }
          let tries = 0;
          while (outbox.size) {
            if (++tries > 200) throw new Error("tablet could not get its marks confirmed");
            await new Promise((r) => setTimeout(r, 5));
            await flush(outbox, token);
          }
        })());
    }
  }

  async function flush(outbox: Map<string, any>, token: string) {
    if (!outbox.size) return;
    report.requests++;
    const submissions = [...outbox].map(([submissionId, m]) => ({ submissionId, ...m }));
    if (Math.random() < drop / 2) { report.dropped++; return; } // lost on the way to the server
    const res = await post("/api/judge/marks", { submissions }, token);
    if (Math.random() < drop / 2) { report.dropped++; return; } // server stored it, reply lost
    for (const r of res.results) {
      if (r.status === "accepted") outbox.delete(r.submissionId);
      else throw new Error(`mark ${r.status}: ${r.message}`);
    }
  }

  await Promise.all(tablets);

  for (const ev of data.events) {
    if (!setup.events.some((e: any) => e.id === ev.id)) continue;
    const { version } = await post("/api/recorder/publish", { eventId: ev.id }, rec);
    report.versions[ev.id] = version;
    const sheet = await (await fetch(`${base}/api/public/sheet?event=${ev.id}&v=${version}`)).json();
    for (const src of ev.entries) {
      const row = sheet.event.entries.find((e: any) => e.name === src.name);
      if (!row) { report.mismatches.push(`${ev.id}: ${src.name} missing from sheet`); continue; }
      if (row.total !== src.printed.total) report.mismatches.push(`${ev.id}: ${src.name} total ${row.total}, ISS ${src.printed.total}`);
      row.figures.forEach((fg: any, i: number) => { if (fg.score !== src.printed.figureScores[i]) report.mismatches.push(`${ev.id}: ${src.name} figure ${i + 1} ${fg.score}, ISS ${src.printed.figureScores[i]}`); });
      const wantRank = src.ranked === false ? null : src.rank ?? null;
      if (wantRank !== null && row.rank !== wantRank) report.mismatches.push(`${ev.id}: ${src.name} rank ${row.rank}, ISS ${wantRank}`);
      if (src.ranked === false && row.rank !== null) report.mismatches.push(`${ev.id}: ${src.name} should not rank`);
    }
  }
  return report;
}

if (import.meta.main) {
  const base = process.argv[2] ?? "http://localhost:8080";
  const i = process.argv.indexOf("--drop");
  const r = await simulate(base, { drop: i > 0 ? Number(process.argv[i + 1]) : 0.3 });
  console.log(`${r.tablets} simulated tablets sent ${r.marks} marks in ${r.requests} requests (${r.dropped} dropped by the fake network).`);
  console.log(r.mismatches.length ? `MISMATCHES:\n  ${r.mismatches.join("\n  ")}` : "All published totals, figure scores and ranks match the ISS printouts.");
  process.exit(r.mismatches.length ? 1 : 0);
}
