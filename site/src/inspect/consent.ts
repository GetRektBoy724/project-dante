/**
 * Consent to fetch a PDB from Microsoft's symbol server.
 *
 * Fetching from msdl tells Microsoft the visitor's IP address and the page
 * they came from, so it never happens without an explicit yes. The page must
 * show what leaves the device first: consent cannot be given from `idle`,
 * only from `disclosed`. A refusal is final for the session, so a repeated
 * prompt cannot wear the visitor down.
 *
 * The state lives in memory only. Nothing is persisted.
 */
export type ConsentState =
  | { kind: "idle" }
  | { kind: "disclosed" }
  | { kind: "given" }
  | { kind: "declined" };

/** The visitor has been shown what a fetch reveals; no decision yet. */
export function disclose(state: ConsentState): ConsentState {
  return state.kind === "idle" ? { kind: "disclosed" } : state;
}

/** Records the visitor's answer. Ignored unless the disclosure was shown. */
export function giveConsent(state: ConsentState, agreed: boolean): ConsentState {
  if (state.kind !== "disclosed") return state;
  return agreed ? { kind: "given" } : { kind: "declined" };
}

export function consentGiven(state: ConsentState): boolean {
  return state.kind === "given";
}
