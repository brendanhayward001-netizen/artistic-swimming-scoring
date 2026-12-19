// Competition-level eligibility rules that decide whether an entry ranks.
// Kept separate from scoring: an ineligible swimmer is still scored.

export interface EligibilityRules {
  /**
   * A swimmer entered in a Novice event may also swim the matching non-Novice
   * event but does not rank or earn club points there.
   * Source: Brendan's understanding of NAG 2026 (Matida, 12 & Under figures);
   * still to be confirmed in the Swimming SA / association Novice rules.
   */
  noviceSwimmersUnrankedInOpenEvents: boolean;
}

export const DEFAULT_ELIGIBILITY: EligibilityRules = { noviceSwimmersUnrankedInOpenEvents: true };

export interface EventRef { id: string; novice: boolean; entries: { name: string; club?: string; ranked?: boolean; athleteId?: string }[] }

/** Until there is a proper athlete register, a swimmer is identified by athleteId, else name + club. */
const swimmerKey = (e: { name: string; club?: string; athleteId?: string }) =>
  e.athleteId ?? `${e.name.trim().toUpperCase()}|${(e.club ?? "").trim().toUpperCase()}`;

/**
 * Sets ranked = false on entries that the rules make ineligible to place.
 * Never turns ranking back on for an entry the recorder already set to false.
 * Returns the entries it changed, with a reason, for the audit trail.
 */
export function applyEligibility(events: EventRef[], rules: EligibilityRules = DEFAULT_ELIGIBILITY): { eventId: string; name: string; reason: string }[] {
  const changes: { eventId: string; name: string; reason: string }[] = [];
  if (!rules.noviceSwimmersUnrankedInOpenEvents) return changes;
  const noviceSwimmers = new Set(events.filter((ev) => ev.novice).flatMap((ev) => ev.entries.map(swimmerKey)));
  for (const ev of events.filter((ev) => !ev.novice)) {
    for (const e of ev.entries) {
      if (e.ranked !== false && noviceSwimmers.has(swimmerKey(e))) {
        e.ranked = false;
        changes.push({ eventId: ev.id, name: e.name, reason: "Entered in a Novice event, so does not rank in a non-Novice event" });
      }
    }
  }
  return changes;
}
