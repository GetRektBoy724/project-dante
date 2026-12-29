/**
 * Inspect Worker: runs the WASM PDB decoder off the main thread.
 *
 * `runInspect` holds all the logic and is pure (synchronous, no `self`),
 * so it is tested directly in Node against the real WASM artifact; the
 * `self.onmessage` harness at the bottom is the only Worker-specific part.
 */
import { assemble, instantiateModule } from "@dante/ingestion/pure";
import { identifyBytes, type Identification } from "./identify.js";
import { FILE_CAP_BYTES, MACHINE_X86, type DecodeStage, type MainMessage, type ErrorCode, type WorkerMessage } from "./protocol.js";

export interface InspectHooks {
  /** Replaces the identifier; tests use it to inject an x86 machine. */
  identify?: (bytes: Uint8Array) => Identification;
}

const STAGES: DecodeStage[] = ["types", "publics"];

/**
 * Decodes `fileBytes` with the decoder in `wasmBytes`, reporting through
 * `post`. Never throws: every failure becomes an `error` message.
 */
export function runInspect(
  wasmBytes: Uint8Array<ArrayBuffer>,
  fileBytes: Uint8Array,
  post: (msg: WorkerMessage) => void,
  hooks: InspectHooks = {},
): void {
  /** The identification, once `identify` was posted; before that a failure is never the file's fault. */
  let identification: Identification | null = null;
  try {
    if (fileBytes.length > FILE_CAP_BYTES) {
      post({ type: "error", code: "refused-too-large", detail: `${fileBytes.length} bytes exceeds the ${FILE_CAP_BYTES}-byte cap` });
      return;
    }

    const module = instantiateModule(wasmBytes, {
      onProgress: (stage, count) => post({ type: "stage", stage: STAGES[stage]!, count }),
    });
    const input = module.input(fileBytes);
    try {
      identification = hooks.identify ? hooks.identify(fileBytes) : identifyBytes(fileBytes, module.identify);
      post({ type: "identify", identification });

      if (identification.kind !== "unknown" && identification.machine === MACHINE_X86) {
        post({ type: "error", code: "refused-x86", detail: "x86 PDBs are not decoded" });
        return;
      }
      if (identification.kind !== "pdb") {
        post({
          type: "error",
          code: "not-a-pdb",
          detail: identification.kind === "pe" ? "the file is a PE, not a PDB" : "the file is not recognised as a PDB",
        });
        return;
      }

      const types = module.decodeTypes(input);
      post({ type: "types", envelope: types });
      const publics = module.decodePublics(input);
      post({ type: "publics", publics });
      post({ type: "done", envelope: assemble(types, publics) });
    } finally {
      module.release(input);
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const code = failureCode(err, identification);
    post({ type: "error", code, detail });
  }
}

function failureCode(err: unknown, identification: Identification | null): ErrorCode {
  if (err instanceof WebAssembly.RuntimeError) return "oom";
  // a failure before identification (bad wasm module, allocation) is not the file's
  if (identification === null) return "corrupt";
  return identification.kind === "pdb" ? "corrupt" : "not-a-pdb";
}

// ---------- Worker harness ----------

// Importing this module in Node (the tests) defines no `self`; only a Worker does.
// `DedicatedWorkerGlobalScope` is not in the DOM lib, so the harness names what it uses.
interface WorkerScope {
  postMessage(message: WorkerMessage): void;
  addEventListener(type: "message", listener: (event: MessageEvent<MainMessage>) => void): void;
}

const scope = typeof self !== "undefined" && typeof document === "undefined" ? (self as unknown as WorkerScope) : null;

let wasmBytes: Uint8Array<ArrayBuffer> | null = null;

scope?.addEventListener("message", (event: MessageEvent<MainMessage>) => {
  const msg = event.data;
  if (msg.type === "init") {
    wasmBytes = new Uint8Array(msg.wasm);
    return;
  }
  if (msg.type === "inspect" && scope) {
    if (wasmBytes === null) {
      scope.postMessage({ type: "error", code: "corrupt", detail: "inspect reached the worker before init" } satisfies WorkerMessage);
      return;
    }
    runInspect(wasmBytes, new Uint8Array(msg.bytes), (m) => scope.postMessage(m));
  }
});
