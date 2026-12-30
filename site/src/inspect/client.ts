/**
 * Main-thread driver for the inspect Worker (`./worker.ts`).
 *
 * The wasm module is fetched once per page (module-wide) and a copy is
 * sent to every worker; each file is transferred, never structured-cloned.
 */
import { WASM_URL, type WorkerMessage } from "./protocol.js";

export interface Inspector {
  /**
   * Decodes `bytes` off the main thread. `bytes` must be no larger than
   * `FILE_CAP_BYTES` (the worker refuses larger files). Messages arrive
   * through `onMessage` until it receives `done` or `error`; do not start
   * another `inspect` before one of those has arrived.
   */
  inspect(bytes: Uint8Array, onMessage: (msg: WorkerMessage) => void): void;
  /** Abandons any decode in flight; the worker is replaced, so no further messages arrive for it. */
  cancel(): void;
  /** Ends the inspector for good: the worker is terminated and not replaced. */
  dispose(): void;
}

let wasmPromise: Promise<ArrayBuffer> | null = null;

function fetchWasm(): Promise<ArrayBuffer> {
  wasmPromise ??= fetch(WASM_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`GET ${WASM_URL}: ${response.status}`);
      return response.arrayBuffer();
    })
    .catch((err: unknown) => {
      wasmPromise = null;
      throw err;
    });
  return wasmPromise;
}

function spawn(): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
}

export function createInspector(): Inspector {
  let worker = spawn();
  let ready: Promise<void> | null = null;
  let busy = false;

  // the worker is replaced on cancel; a callback bound to the old one must not post to it
  function initialise(): Promise<void> {
    const target = worker;
    return fetchWasm().then((wasm) => {
      if (target !== worker) return;
      const copy = wasm.slice(0);
      target.postMessage({ type: "init", wasm: copy }, [copy]);
    });
  }

  return {
    inspect(bytes, onMessage) {
      const target = worker;
      busy = true;
      const deliver = (msg: WorkerMessage): void => {
        if (msg.type === "done" || msg.type === "error") busy = false;
        onMessage(msg);
      };
      target.onmessage = (event: MessageEvent<WorkerMessage>) => deliver(event.data);
      target.onerror = (event) => deliver({ type: "error", code: "corrupt", detail: event.message });
      ready ??= initialise();
      ready.then(
        () => {
          if (target !== worker) return;
          // a view spanning its whole buffer is handed over as is; anything else is copied
          const whole = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
          const buffer = whole ? bytes.buffer : bytes.slice().buffer;
          target.postMessage({ type: "inspect", bytes: buffer }, [buffer]);
        },
        (err: unknown) => {
          if (target !== worker) return;
          // a failed load is forgotten, so dropping the file again retries the download
          ready = null;
          deliver({ type: "error", code: "decoder-unavailable", detail: `loading ${WASM_URL} failed: ${err instanceof Error ? err.message : String(err)}` });
        },
      );
    },
    cancel() {
      // an idle worker is kept: a replacement has to download its script
      // again, which fails offline
      if (!busy) return;
      worker.terminate();
      worker = spawn();
      ready = null;
      busy = false;
    },
    dispose() {
      worker.terminate();
    },
  };
}
