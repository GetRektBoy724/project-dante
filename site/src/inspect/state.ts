/**
 * State of the `/inspect` page. Pure: no DOM, no Worker, no clock. The view
 * (`./view.ts`) turns Worker messages into actions and re-renders.
 *
 * Phases: `idle` -> `identifying` -> (`identified` for a PE, `inCorpus` for
 * an exact corpus build, otherwise `parsing`) -> `done` | `failed` |
 * `cancelled`. Consent to fetch from msdl rides along in every phase and
 * follows `./consent.ts`.
 */
import { disclose, giveConsent, type ConsentState } from "./consent.js";
import type { Identification } from "./identify.js";
import { archFromMachine, matchCorpus, type CorpusMatch, type Extraction } from "./match.js";
import type { ErrorCode } from "./protocol.js";
import type { StoreIndex } from "../store.js";
import type { WasmEnvelope } from "@dante/ingestion/pure";

interface Common {
  /** The dropped file's name; null before a file is chosen. */
  name: string | null;
  size: number;
  consent: ConsentState;
  /** IndexedDB opt-in: keep a local copy for a faster re-open. Off by default. */
  keepLocal: boolean;
}

export type InspectState = Common &
  (
    | { phase: "idle" }
    | { phase: "identifying" }
    | { phase: "identified"; identification: Identification }
    | { phase: "inCorpus"; identification: Identification; match: CorpusMatch }
    | {
        phase: "parsing";
        identification: Identification;
        match: CorpusMatch | null;
        /** Last `stage` counter; null until the decoder reports one. */
        progress: number | null;
        /** Records decoded; null until the `types` message. */
        records: number | null;
        /** Public symbols decoded; null until the `publics` message. */
        publics: number | null;
      }
    | {
        phase: "done";
        identification: Identification;
        match: CorpusMatch | null;
        envelope: WasmEnvelope;
      }
    | { phase: "failed"; code: ErrorCode; detail: string }
    | { phase: "cancelled" }
  );

export type InspectAction =
  | { type: "fileChosen"; name: string; size: number }
  | { type: "identify"; identification: Identification; index: StoreIndex | null }
  | { type: "prefilled"; identification: Identification }
  | { type: "parseAnyway" }
  | { type: "stage"; stage: string; count: number }
  | { type: "types"; count: number }
  | { type: "publics"; publics: WasmEnvelope["publics"] }
  | { type: "done"; envelope: WasmEnvelope }
  | { type: "restored"; name: string; envelope: WasmEnvelope; identification: Identification; index: StoreIndex | null }
  | { type: "error"; code: ErrorCode; detail: string }
  | { type: "consentShown" }
  | { type: "consentAnswered"; agreed: boolean }
  | { type: "fetchSettled" }
  | { type: "keepLocal"; on: boolean }
  | { type: "cancelled" }
  | { type: "reset" };

export function initialInspectState(): InspectState {
  return { phase: "idle", name: null, size: 0, consent: { kind: "idle" }, keepLocal: false };
}

/** The identity `matchCorpus` compares: guid + age from the file, arch from its machine. */
export function extractionOf(identification: Identification): Extraction | null {
  switch (identification.kind) {
    case "pdb":
      return { guid: identification.guid, age: identification.age, arch: archFromMachine(identification.machine) };
    case "pe":
      // a PE without a debug entry has no identity to match
      if (identification.guid == null) return null;
      return { guid: identification.guid, age: identification.age, arch: archFromMachine(identification.machine) };
    default:
      return null;
  }
}

function matchOf(identification: Identification, index: StoreIndex | null): CorpusMatch | null {
  if (!index) return null;
  const extraction = extractionOf(identification);
  return extraction ? matchCorpus(extraction, index) : { exact: null, guidOnly: [] };
}

export function reduceInspect(state: InspectState, action: InspectAction): InspectState {
  switch (action.type) {
    case "reset": {
      // a refusal to fetch from the symbol server holds for the whole visit,
      // so "start over" cannot bring the offer back
      const fresh = initialInspectState();
      return {
        ...fresh,
        keepLocal: state.keepLocal,
        consent: state.consent.kind === "declined" ? state.consent : fresh.consent,
      };
    }
    case "keepLocal":
      return { ...state, keepLocal: action.on };
    case "consentShown":
      return { ...state, consent: disclose(state.consent) };
    case "consentAnswered":
      return { ...state, consent: giveConsent(state.consent, action.agreed) };
    case "fetchSettled":
      // consent covers one fetch: a retry must ask again
      if (state.consent.kind !== "given") return state;
      return { ...state, consent: { kind: "idle" } };
    case "fileChosen":
      return { ...state, phase: "identifying", name: action.name, size: action.size };
    case "restored":
      return {
        ...state,
        phase: "done",
        name: action.name,
        identification: action.identification,
        match: matchOf(action.identification, action.index),
        envelope: action.envelope,
      };
    case "prefilled":
      // a reproduction link lands on the fetch offer, consent still to ask
      if (state.phase !== "idle") return state;
      return { ...state, phase: "identified", identification: action.identification, name: action.identification.kind === "pe" ? action.identification.pdbName : null };
    case "identify": {
      if (state.phase !== "identifying") return state;
      const match = matchOf(action.identification, action.index);
      if (action.identification.kind === "pe") {
        return { ...state, phase: "identified", identification: action.identification };
      }
      // the corpus already publishes this exact build: stop decoding and offer the link
      if (match?.exact) {
        return { ...state, phase: "inCorpus", identification: action.identification, match };
      }
      return {
        ...state,
        phase: "parsing",
        identification: action.identification,
        match,
        progress: null,
        records: null,
        publics: null,
      };
    }
    case "parseAnyway": {
      if (state.phase !== "inCorpus") return state;
      return {
        ...state,
        phase: "parsing",
        progress: null,
        records: null,
        publics: null,
      };
    }
    case "stage":
      return state.phase === "parsing" ? { ...state, progress: action.count } : state;
    case "types":
      return state.phase === "parsing" ? { ...state, records: action.count } : state;
    case "publics":
      return state.phase === "parsing" ? { ...state, publics: action.publics.length } : state;
    case "done":
      return state.phase === "parsing" ? { ...state, phase: "done", envelope: action.envelope } : state;
    case "error": {
      // a PE is refused by the decoder by design; the identify card (and its
      // fetch offer) stays up instead of a failure
      if (state.phase === "identified" && action.code === "not-a-pdb") return state;
      if (state.phase === "identifying" || state.phase === "parsing") {
        return { ...common(state), phase: "failed", code: action.code, detail: action.detail };
      }
      return state;
    }
    case "cancelled":
      return state.phase === "identifying" || state.phase === "parsing"
        ? { ...common(state), phase: "cancelled" }
        : state;
  }
}

/** The fields every phase carries; terminal phases drop the decode's progress. */
function common(state: InspectState): Common {
  return { name: state.name, size: state.size, consent: state.consent, keepLocal: state.keepLocal };
}
