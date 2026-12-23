import type { PanelRules } from "./panel.ts";
import type { RoundingMode } from "./rational.ts";

/**
 * A figures rule set. Everything that varies between competitions lives here,
 * so Novice, age-group and provincial variations are data, not code.
 */
export interface FiguresRuleSet extends PanelRules {
  id: string;
  description: string;
  /**
   * Decimal places the figure score (trimmed average) is rounded to before it
   * is multiplied by the DD. null = keep it exact (no intermediate rounding).
   */
  figureScorePlaces: number | null;
  /**
   * Overall figures total = sum(figureScore x DD) / sum(DD) x totalScale - penalties.
   * With totalScale 10 a perfect swim scores 100.
   */
  totalScale: string;
  /** Where penalty points are subtracted. Only "total" is seen on the ISS sheets so far. */
  penaltyAppliesTo: "total";
  /** Decimal places for printed totals, and rounding mode for all rounding. */
  totalPlaces: number;
  rounding: RoundingMode;
  /** A total below zero after penalties is shown as zero (confirmed by Brendan 2026-12-19). */
  floorTotalAtZero: boolean;
}

const base = {
  marks: { min: "0", max: "10", step: "0.1" },
  trim: { highest: 1, lowest: 1 },
  figureScorePlaces: null,
  totalScale: "10",
  penaltyAppliesTo: "total" as const,
  totalPlaces: 4,
  rounding: "half-up" as const,
  floorTotalAtZero: true,
};

export const RULE_SETS: Record<string, FiguresRuleSet> = {
  "figures-5-judges": {
    ...base,
    id: "figures-5-judges",
    description: "Figures, panel of 5: cancel highest and lowest, average the middle 3",
    judges: 5,
  },
  "figures-6-judges": {
    ...base,
    id: "figures-6-judges",
    description: "Figures, panel of 6: cancel highest and lowest, average the middle 4",
    judges: 6,
  },
  "figures-7-judges": {
    ...base,
    id: "figures-7-judges",
    description: "Figures, panel of 7: cancel highest and lowest, average the middle 5 (not yet checked against ISS)",
    judges: 7,
  },
};

export type ElementType = "TRE" | "HYBRID" | "ACRO" | "ChoHY";
export type AcrobaticKind = "pair" | "team";
export type ArtisticComponent = "choreography" | "performance" | "transitions";
export type SyncError = "small" | "obvious" | "major";
export type TieBreak = "elements" | "choreography" | "difficulty";

/**
 * A routines rule set (World Aquatics format). Factors are not here: they depend
 * on the event (solo/duet/team, technical/free, age group), so each event carries
 * its own. See RoutineEventConfig in routines.ts.
 */
export interface RoutineRuleSet extends PanelRules {
  id: string;
  description: string;
  /** A missing judge's mark is the average of the other judges, rounded to the mark step. */
  fillMissingMark: boolean;
  /** DD given when the technical controllers do not confirm the declared element. */
  baseMarks: Record<Exclude<ElementType, "ACRO">, string> & {
    /** Pair acrobatics (duets) have a lower base mark than team ones (Courtney Musson, 2026-12-23). */
    ACRO: Record<AcrobaticKind, string>;
  };
  /** An element gets the base mark when at least this many difficulty controllers say so. */
  baseMarkVotes: number;
  /** Artistic component score = trimmed average x this x the component factor. */
  artisticScale: string;
  sync: {
    /** Number of synchronisation judges; their error counts are averaged. */
    judges: number;
    deductions: Record<SyncError, string>;
    /** Deductions can bring the elements score to 0 but not below it. */
    cappedAtElements: boolean;
  };
  /** What separates equal totals, in order. Still equal after these = shared rank. */
  tieBreaks: TieBreak[];
  /** Decimal places for printed scores, and rounding mode for all rounding. */
  totalPlaces: number;
  rounding: RoundingMode;
  floorTotalAtZero: boolean;
}

export const ROUTINE_RULE_SETS: Record<string, RoutineRuleSet> = {
  "routines-wa-5-judges": {
    id: "routines-wa-5-judges",
    description: "World Aquatics routines, panels of 5: cancel highest and lowest, average the middle 3",
    judges: 5,
    marks: { min: "0", max: "10", step: "0.25" },
    trim: { highest: 1, lowest: 1 },
    fillMissingMark: true,
    baseMarks: { TRE: "0", HYBRID: "0.5", ACRO: { pair: "0.1", team: "0.5" }, ChoHY: "0" },
    baseMarkVotes: 2, // of 3 (Courtney Musson, 2026-12-23)
    artisticScale: "3",
    sync: { judges: 2, deductions: { small: "0.1", obvious: "0.5", major: "3.0" }, cappedAtElements: true },
    tieBreaks: ["elements", "choreography", "difficulty"],
    totalPlaces: 4,
    rounding: "half-up",
    floorTotalAtZero: true,
  },
};
