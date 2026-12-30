/**
 * Messages between the main thread and the inspect Worker
 * (`site/src/inspect/worker.ts`).
 *
 * ORDERING: the main thread MUST send `init` (the WASM module bytes) and
 * only then `inspect`. An `inspect` that reaches a worker which has not
 * been initialised is answered with an `error` and nothing is decoded.
 * `cancel` may be sent at any time; the client terminates the worker
 * instead of relying on it, because WASM cannot be interrupted mid-decode.
 *
 * Worker -> main: `identify`, then per decode stage a `stage` progress
 * message, then `types`, `publics` and finally `done`. Any failure ends
 * the stream with exactly one `error` and no `done`.
 */
import type { Identification } from "./identify.js";
import type { TypesPart, WasmEnvelope } from "@dante/ingestion/pure";

export type ErrorCode =
  | "oom"
  | "corrupt"
  | "decoder-unavailable"
  | "cancelled"
  | "cancelled-by-user"
  | "refused-x86"
  | "refused-too-large"
  | "not-a-pdb";

export type DecodeStage = "types" | "publics";

export type WorkerMessage =
  | { type: "identify"; identification: Identification }
  | { type: "stage"; stage: DecodeStage; count: number }
  | { type: "types"; envelope: TypesPart }
  | { type: "publics"; publics: WasmEnvelope["publics"] }
  | { type: "done"; envelope: WasmEnvelope }
  | { type: "error"; code: ErrorCode; detail: string };

export type MainMessage =
  | { type: "init"; wasm: ArrayBuffer }
  | { type: "inspect"; bytes: ArrayBuffer }
  | { type: "cancel" };

/**
 * Files larger than this are refused before the decoder sees them. The
 * value is `fileCapBytes` in `site/test/inspect-budgets.json`; the test
 * suite asserts the two agree.
 */
export const FILE_CAP_BYTES = 67108864;

/** IMAGE_FILE_HEADER.Machine for x86. */
export const MACHINE_X86 = 0x014c;

export const WASM_URL = "/wasm/dante-pdb.wasm";
