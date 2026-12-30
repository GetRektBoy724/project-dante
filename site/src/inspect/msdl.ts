/**
 * Fetches a PDB from Microsoft's symbol server, only with the visitor's
 * consent (see `consent.ts`).
 *
 * `fetch` is injected so the consent gate can be tested by counting calls.
 * The request goes to the API's /pdb route, which asks the symbol server for
 * the same PDB that a build page's download link points at.
 */
import { API_URL } from "../api.js";
import { consentGiven, type ConsentState } from "./consent.js";
import type { Identification } from "./identify.js";

/** What to fetch: the PDB an identified file names. */
export interface FetchSource {
  kind: "pe" | "pdb";
  /**
   * The PDB's file name. For a PE this comes from its debug directory; for a
   * bare PDB it is the name of the file itself, which the PDB does not carry.
   */
  pdbName: string | null;
  identification: Identification;
}

export interface FetchProgress {
  /** Bytes received so far. */
  loaded: number;
  /** Total bytes when the server sent a length, otherwise null. */
  total: number | null;
}

export interface StartFetchOptions {
  source: FetchSource;
  consent: ConsentState;
  /** Defaults to the global `fetch`; tests pass a spy. */
  fetch?: typeof fetch;
  onProgress?: (progress: FetchProgress) => void;
  signal?: AbortSignal;
}

const DISCLOSURE =
  "Fetching a PDB goes through this site's API, which downloads it from msdl.microsoft.com. " +
  "The API sees your IP address and which PDB you asked for. " +
  "This only happens if you agree; nothing is sent otherwise.";

/** The error raised when a fetch is attempted without consent. */
export class ConsentRequiredError extends Error {
  constructor() {
    super(`Not fetching without consent. ${DISCLOSURE}`);
    this.name = "ConsentRequiredError";
  }
}

function pdbIdentity(source: FetchSource): { pdbName: string; guid: string; age: number } {
  const { identification } = source;
  const pdbName = source.pdbName;
  if (!pdbName) throw new Error("This file names no PDB, so there is nothing to fetch.");
  if (identification.kind === "unknown" || identification.guid == null || identification.age == null) {
    throw new Error("This file's PDB identity could not be read, so there is nothing to fetch.");
  }
  return { pdbName, guid: identification.guid, age: identification.age };
}

/**
 * Starts the download. Returns a promise for the PDB bytes. Rejects with
 * `ConsentRequiredError`, having made no request, unless consent is given.
 */
export function startFetch(options: StartFetchOptions): { promise: Promise<Uint8Array>; url: string } {
  const doFetch = options.fetch ?? fetch;
  const { source } = options;
  const { pdbName, guid, age } = pdbIdentity(source);
  // The browser cannot fetch msdl directly: it answers with a redirect that
  // carries no CORS header, so the browser stops at the redirect. The API
  // fetches the PDB and streams it back.
  const api = import.meta.env.DEV ? "" : API_URL;
  const url = `${api}/pdb?${new URLSearchParams({ name: pdbName, guid, age: String(age) })}`;

  const promise = (async () => {
    if (!consentGiven(options.consent)) throw new ConsentRequiredError();
    const response = await doFetch(url, { mode: "cors", signal: options.signal });
    if (!response.ok) throw new Error(`Fetching the PDB failed (HTTP ${response.status})`);
    const total = response.body ? null : Number(response.headers.get("content-length")) || null;
    const bytes = new Uint8Array(await readWithProgress(response, options.onProgress, total, options.signal));
    return bytes;
  })();

  return { promise, url };
}

async function readWithProgress(
  response: Response,
  onProgress: ((progress: FetchProgress) => void) | undefined,
  total: number | null,
  signal: AbortSignal | undefined,
): Promise<ArrayBuffer> {
  if (!response.body) {
    return response.arrayBuffer();
  }
  const reader = response.body.getReader();
  // an abort mid-download stops the read: the view has moved on, so the
  // remaining bytes must not be buffered for a result nobody will show
  const stop = (): void => void reader.cancel(signal?.reason).catch(() => undefined);
  signal?.addEventListener("abort", stop, { once: true });
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const report = (): void => onProgress?.({ loaded, total });
  report();
  for (;;) {
    const { done, value } = await reader.read();
    // a cancelled reader reports done; that is an abort, never a complete file
    if (done) {
      if (signal?.aborted) throw signal.reason;
      break;
    }
    chunks.push(value);
    loaded += value.byteLength;
    report();
  }
  const joined = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined.buffer;
}
