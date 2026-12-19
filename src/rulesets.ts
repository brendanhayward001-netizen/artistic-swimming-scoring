import type { RoundingMode } from "./rational.ts";

/**
 * A figures rule set. Everything that varies between competitions lives here,
 * so Novice, age-group and provincial variations are data, not code.
 */
export interface FiguresRuleSet {
  id: string;
  description: string;
  /** Number of judges on each figure panel. */
  judges: number;
  /** Lowest and highest allowed judge mark, and the mark step (e.g. 0.1). */
  marks: { min: string; max: string; step: string };
  /** How many of the highest and lowest marks to cancel before averaging. */
  trim: { highest: number; lowest: number };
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
  /** A total below zero after penalties is shown as zero. (Assumed, not yet seen on a sheet.) */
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
