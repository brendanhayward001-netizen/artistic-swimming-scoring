// Factors for each kind of routine event, as used at NAG 2026 (checked against the test
// data in test/setup.test.ts). They only fill in the setup form; every event keeps its own
// copy, so changing one here never changes an existing competition.

import type { RoutineEventConfig } from "./routines.ts";

export interface RoutinePreset extends RoutineEventConfig {
  id: string;
  label: string;
  /** Duets and teams have synchronisation judges; solos do not. */
  sync: boolean;
}

const ai = (choreography: string, performance: string, transitions: string) => ({ choreography, performance, transitions });

export const ROUTINE_PRESETS: RoutinePreset[] = [
  { id: "solo-tech", label: "Solo technical, Junior or Senior", sync: false, elementFactors: { TRE: "1.00", HYBRID: "0.20" }, artisticFactors: ai("1.40", "1.20", "1.40") },
  { id: "duet-tech", label: "Duet technical, Senior", sync: true, acrobatics: "pair", elementFactors: { TRE: "1.10", HYBRID: "0.15", ACRO: "1.30" }, artisticFactors: ai("1.60", "1.40", "1.60") },
  { id: "team-tech", label: "Team technical, Senior", sync: true, acrobatics: "team", elementFactors: { TRE: "1.20", HYBRID: "0.15", ACRO: "0.50" }, artisticFactors: ai("1.60", "1.40", "1.60") },
  { id: "solo-free-young", label: "Solo free, Novice, 12 & Under or Youth", sync: false, elementFactors: { HYBRID: "0.20" }, artisticFactors: ai("0.70", "0.70", "1.20") },
  { id: "solo-free", label: "Solo free, Junior or Senior", sync: false, elementFactors: { HYBRID: "0.30", ChoHY: "5.40" }, artisticFactors: ai("1.60", "1.30", "2.50") },
  { id: "duet-free-young", label: "Duet free, Novice, 12 & Under or Youth", sync: true, acrobatics: "pair", elementFactors: { HYBRID: "0.20", ACRO: "1.10" }, artisticFactors: ai("0.80", "0.80", "1.30") },
  { id: "duet-free", label: "Duet free, Junior or Senior", sync: true, acrobatics: "pair", elementFactors: { HYBRID: "0.30", ACRO: "1.30" }, artisticFactors: ai("1.50", "1.60", "2.60") },
  { id: "mixed-duet-free-young", label: "Mixed duet free, Youth", sync: true, acrobatics: "pair", elementFactors: { HYBRID: "0.15", ACRO: "0.70", ChoHY: "2.00" }, artisticFactors: ai("1.40", "1.20", "2.20") },
  { id: "team-free-young", label: "Team free, Youth", sync: true, acrobatics: "team", elementFactors: { HYBRID: "0.15", ACRO: "0.40" }, artisticFactors: ai("0.80", "0.80", "1.30") },
  { id: "team-free", label: "Team free, Senior", sync: true, acrobatics: "team", elementFactors: { HYBRID: "0.20", ACRO: "0.60" }, artisticFactors: ai("1.40", "1.50", "2.40") },
];
