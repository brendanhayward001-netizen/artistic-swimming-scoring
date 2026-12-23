// Names and text shared by the recorder screen and the results sheet for routines.
export const COMPONENTS = { choreography: "Choreography & Musicality", performance: "Performance", transitions: "Transitions" };
export const ERRORS = { small: "Small errors", obvious: "Obvious errors", major: "Major errors" };
export const PANEL_NAMES = { E: "Elements", A: "Artistic Impression", S: "Synchronisation", D: "Difficulty" };
export const cell = (m) => (m === null ? "–" : m === "AVG" ? "avg" : m);
