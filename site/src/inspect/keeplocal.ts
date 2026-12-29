/**
 * Optional local copy of the last inspected file (IndexedDB), so re-opening
 * the same file skips the decode. Off unless the visitor opts in; nothing
 * ever leaves the browser. Any failure here is harmless: the file is simply
 * decoded again, so every helper degrades to "no copy".
 */
import type { WasmEnvelope } from "@dante/ingestion/pure";
import type { Identification } from "./identify.js";

const DB_NAME = "dante-inspect";
const STORE = "pdb";
const KEY = "last";

export interface KeptCopy {
  hash: string;
  name: string;
  bytes: Uint8Array;
  envelope: WasmEnvelope;
  identification: Identification;
}

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      // a blocked or unavailable IndexedDB only costs the faster re-open
      resolve(null);
    };
  });
}

async function withStore<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const transaction = db.transaction(STORE, "readwrite");
    const request = run(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      db.close();
      resolve(null);
    };
    transaction.oncomplete = () => db.close();
  });
}

export async function hashBytes(bytes: Uint8Array): Promise<string | null> {
  // subtle is absent on insecure origins; without a hash there is no key
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The kept copy, when it is of the file hashed `hash`. */
export async function readKept(hash: string): Promise<KeptCopy | null> {
  const kept = await withStore((store) => store.get(KEY) as IDBRequest<KeptCopy | undefined>);
  return kept?.hash === hash ? kept : null;
}

export function writeKept(copy: KeptCopy): Promise<IDBValidKey | null> {
  return withStore((store) => store.put(copy, KEY));
}

/** Removes the kept copy, so nothing of the file stays in this browser. */
export function deleteKept(): Promise<undefined | null> {
  return withStore((store) => store.clear());
}
