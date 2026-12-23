# Artistic swimming scoring engine

Scoring core for the ISS replacement. Figures and routines (technical and free) are
done; Masters and championship ranking follow. TypeScript, no dependencies, runs on Node 22.18+
(native type stripping), and the same code can run in the browser on the tablets.

    npm test                  # unit tests, NAG 2026 regression, server end-to-end
    npm run verify:nag2026    # side-by-side report vs the printed ISS sheets
    npm run demo              # scoring prototype with the NAG 2026 events loaded

## Prototype (judge tablets + chief recorder)

For your own competition, run `npm start` and open `/setup` (see Competition setup below).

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
`node scripts/simulate-routines.ts http://<laptop>:8080` does the same for every
technical and free routine event, on every printed value.

### Routines

Tablets log in to a panel seat, each person with their own PIN. A seat fills in one
card per routine; the draft is saved on the tablet at every tap and can be changed
until "Send", after which only the chief recorder can change it, with a reason.

- **Elements**: one mark per element, in quarter points.
- **Artistic Impression**: Choreography & Musicality, Performance, Transitions.
- **Synchronisation** (duets and teams): tap for each small, obvious or major error.
  One total per routine per judge, as ISS prints it.
- **Difficulty**: each of the three controllers confirms each element or gives it the base
  mark, on their own card. An element gets the base mark when at least 2 of them say so
  (`baseMarkVotes` in the rule set; Courtney Musson, 2026-12-23).

On the recorder screen, click a mark to correct it, or a judge's button to enter a whole
card (for example from paper). `AVG` uses the average of the other judges, and a seat
with no judge does that by itself. A missing difficulty controller is entered as "No
decision"; the other two must then agree for a base mark, and with fewer than two
decisions the event can't be published. If a tablet's card arrives after the recorder entered marks for that judge,
the recorder's marks stay and any difference goes in the audit trail.

The rules for routines are in `server/routine-event.ts`.

### Competition setup (`/setup`)

Uses the chief recorder login. Each card on the screen saves on its own.

1. **Edit name**: the competition's name and venue, as printed on the sheets.
2. **Add event**: figures (each with its DD, and 5, 6 or 7 judges) or a technical or free
   routine. Choosing the type of routine fills in the factors used at NAG 2026
   (`src/presets.ts`); check them against the rules, or type others.
   If the event has acrobatics, say whether they are pair or team: the base mark differs.
3. **Judges**: a name per seat. New judges get a PIN, shown on the recorder screen. An empty
   Elements or Artistic Impression seat uses the average of the other judges. Difficulty needs at least 2 controllers.
4. **Entries**: name, club and draw, typed or pasted from Excel. Draw lots numbers them at random.
5. **Coach cards** (routines): elements in order with the declared DD, typed or pasted.

Decimal commas are accepted. The top of each event lists what is still missing.

Once an event has marks or a published version, every change needs a reason and is listed on
the next version of the sheet. Changes that would drop marks or match them to the wrong
element are refused: a swimmer with marks can only be scratched, and elements can only be
added or removed at the end. Replacing a judge logs out the old judge's tablet; "Fix name"
corrects a spelling everywhere and keeps the PIN.

**New competition** moves the current one to `data/archive/<time>-<name>/` and starts empty.
To reopen an archived one, stop the server and start it with `--data` pointing at that folder.

Entering a swimmer in a Novice figures event sets them to not rank in other figures events
(see Eligibility). The recorder can reverse that. The rules are in `server/setup.ts`.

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

## Routines formula (confirmed against ISS)

`src/routines.ts`, technical and free routines. Every value printed for them in the
NAG 2026 booklet matches (`npm run verify:nag2026`).

1. Element = middle 3 of 5 marks averaged x DD x element factor. If the technical
   controllers do not confirm the element, the base mark replaces the DD
   (`baseMark: true`): 0 for a TRE, 0.5 for a hybrid or team
   acrobatic, 0.1 for a pair acrobatic (duets; confirmed by Courtney Musson).
2. Artistic Impression component = middle 3 of 5 averaged x 3 x component factor.
3. Synchronisation = average of the 2 judges' error counts x 0.1 / 0.5 / 3.0. The
   deduction stops at the elements score, so it can cancel the elements but never
   eats into Artistic Impression.
4. Total = elements - synchronisation + Artistic Impression - penalties. Penalties are
   listed against an element but come off the total, outside the cap.
5. Nothing is rounded before the elements total and the routine total (4 decimals,
   half-up). Adding up rounded element scores, truncating, or half-even all give
   wrong values somewhere in the booklet.

A missing judge (`null` mark, "Judge AVERAGE" on the ISS sheets) gets the average of the
other judges to the nearest quarter point, before the high and low are cancelled.

Equal totals (WA Part Seven, 7.3): higher elements score, then Choreography and
Musicality, then difficulty, then a shared rank. No NAG 2026 routine tied, so ISS
does not confirm this. The engine reads "elements score" as after synchronisation
deductions and "difficulty" as the awarded DD.

Factors differ per event, so they belong to the event (`elementFactors`,
`artisticFactors`), not the rule set.

## Rule sets

`src/rulesets.ts` holds the rule sets as data: panel size, trim, mark range and
step, intermediate rounding, scale, penalties, decimals and rounding mode.
New competitions or provincial variations should be a new rule set, not new code.

## Test data

`testdata/nag2026/figures.json`: all four NAG 2026 figures events (sheets 01-06),
transcribed by hand from the photos, with the printed figure scores and totals.

`testdata/nag2026/routines.json`: every technical and free routine (no Masters) in the
official booklet, plus the senior tech solo sheet as printed before its correction
(photo 15). That correction happened because one judge's quarter points had been
rounded to one decimal (6.25 as 6.3); the engine refuses such marks. Two sheets hold
marks that are not quarter points, so they set `markStep` to be re-scored as printed.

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
