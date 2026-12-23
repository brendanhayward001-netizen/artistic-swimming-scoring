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

- `/judge` on each tablet: pick event and seat (J1..Jn), then the judge's own PIN. One panel
  judges every figure (as at NAG 2026): figure tabs along the top, swimmers in draw
  order; two taps for a mark (whole number, then tenth), Send.
  Every mark is saved on the tablet first and resent every 2 s until the server
  confirms it. Each mark has an id, so a resend never double-counts. A mark is final
  once sent (Brendan, 2026-12-19); only the chief recorder can change it, with a reason.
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
(21 for the four NAG events) over a network that drops 30% of requests, publishes,
and checks every published total against the ISS printouts.

### https on the pool network (do once)

Browsers only let the judge screen reload with no Wi-Fi on https, so:

1. On the laptop: `node server/main.ts --make-cert 192.168.50.10` (the laptop's fixed
   address on the competition router; with no address it uses the current ones). This
   makes `certs/competition-ca.crt` (a certificate authority for this system, made once,
   valid 10 years) and a server certificate signed by it (valid 397 days; remake any
   time, the tablets keep trusting it). Keep `certs/competition-ca.key` private.
2. Start the server as usual. It now serves https on 8443 and plain http on 8080.
3. On each new tablet open `http://<laptop>:8080/tablet-setup`, download the
   certificate, install it under Settings > Encryption & credentials > Install a
   certificate > CA certificate, then add the judge screen to the home screen.

No openssl needed: certificates are made with Node's own crypto (`server/cert.ts`).
Without certificates the server runs plain http and tablets still save and resend
marks, but only while the judge page stays open.

Judge PINs: every judge gets their own random 4-digit PIN, kept across events
(Brendan, 2026-12-23). The recorder screen shows them (hidden until you tap Show)
and can issue a new one, with a reason; that logs out the judge's tablets. The
PIN itself is never written to the audit trail.

Prototype limits: the setup page assumes https port 8443.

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
