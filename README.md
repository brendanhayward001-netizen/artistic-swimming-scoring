# Artistic swimming scoring engine

Scoring core for the ISS replacement. Figures first; routines, Masters and
championship ranking follow. TypeScript, no dependencies, runs on Node 22.18+
(native type stripping), and the same code can run in the browser on the tablets.

    npm test                  # unit tests, NAG 2026 regression, server end-to-end
    npm run verify:nag2026    # side-by-side report vs the printed ISS sheets
    npm run demo              # figures prototype with the NAG 2026 events loaded

## Figures prototype (judge tablets + chief recorder)

Run on the laptop: `npm run demo` (NAG 2026 events, no marks yet) or
`node server/main.ts --data data --seed-nag2026 --with-marks` (all printed marks
pre-filled). Plain `npm start` reopens whatever is in `./data`. No internet and no
`npm install` needed; the server prints its Wi-Fi addresses on start.

- `/judge` on each tablet: pick event, figure and seat (J1..Jn), PIN (default 0000).
  Swimmers in draw order; two taps for a mark (whole number, then tenth), Send.
  Every mark is saved on the tablet first and resent every 2 s until the server
  confirms it. Each mark has an id, so a resend never double-counts. Once confirmed,
  only the chief recorder can change it.
- `/recorder` on the laptop: name + PIN (default 1234). Live grid of every judge mark
  (missing marks in red, cancelled high/low struck through), figure scores, totals and
  ranks from the engine. Click any mark to correct it or enter it for a judge; a reason
  is required. Penalties, scratch/reinstate, rank/don't rank, all with reasons.
  Publishing is blocked while marks are missing. Tablet status and the audit trail
  are on the right.
- `/results?event=..&v=N`: printable sheet (A4 landscape) with version number, publish
  time and who published it, judge-by-judge marks, scratched swimmers listed, and every
  change since the previous version with who, when and why. Old versions stay
  available and say they are out of date.
- `/live`: list of the latest published version of every event, refreshes itself.

Data lives in `data/state.json` (rewritten atomically on every change) and
`data/audit.jsonl` (append-only). Restarting the server loses nothing.

`npm run simulate http://<laptop>:8080` runs one simulated tablet per figure and seat
(84 for the four NAG events) over a network that drops 30% of requests, publishes,
and checks every published total against the ISS printouts.

Prototype limits: tablets reload the judge screen with no Wi-Fi only on https or
localhost (browser rule for offline caching); on plain http they keep working and
keep retrying as long as the page stays open. One PIN for all judges.

## How a figures total is worked out (confirmed against NAG 2026)

1. Each figure: cancel the single highest and lowest judge mark, average the rest
   (middle 3 of 5, or middle 4 of 6). **Not rounded** at this stage.
2. Weighted sum: figure score x DD for each figure.
3. Total = weighted sum / sum of DDs x 10, minus penalty points.
4. Round the total half-up to 4 decimals. Printed figure scores are the same
   exact averages shown to 4 decimals.

A figure not swum (all judges 0.0) scores 0 and still counts in the DD divisor.
Penalties are listed against a figure on the sheet but subtracted from the total.

All arithmetic is exact (BigInt rationals in `src/rational.ts`); rounding only
happens where the rule set says.

## Rule sets

`src/rulesets.ts` holds the rule sets as data: panel size, trim, mark range and
step, intermediate rounding, scale, penalties, decimals and rounding mode.
New competitions or provincial variations should be a new rule set, not new code.

## Test data

`testdata/nag2026/figures.json`: all four NAG 2026 figures events (sheets 01-06),
transcribed by hand from the photos, with the printed figure scores and totals.

## Entry status

- `ranked` (default): scored and placed.
- `ranked: false`: swims and is scored, but takes no place and earns no club
  points; listed after the ranked swimmers with no rank or draw, and does not
  push anyone down. NAG 2026 example: Matida in 12 & Under figures.
- `scratched: true`: listed, not scored, not ranked.

## Eligibility (`src/eligibility.ts`)

`applyEligibility` sets `ranked: false` automatically from competition rules.
Currently one rule, on by default: a swimmer entered in a Novice event does not
rank in the matching non-Novice event. Based on NAG 2026 practice; still to be
confirmed against the written Novice rules. Every change is returned with a
reason for the audit trail.
