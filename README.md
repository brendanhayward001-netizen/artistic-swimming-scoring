# Artistic swimming scoring engine

Scoring core for the ISS replacement. Figures first; routines, Masters and
championship ranking follow. TypeScript, no dependencies, runs on Node 22.18+
(native type stripping), and the same code can run in the browser on the tablets.

    npm test                  # unit tests + NAG 2026 regression
    npm run verify:nag2026    # side-by-side report vs the printed ISS sheets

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
