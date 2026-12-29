/**
 * Site store client — reads the corpus from the API, which serves it out of
 * R2. Decoded builds are cached in memory for the session.
 */
import type { DumpDocument, CorpusLog } from "@dante/shared";
import { API_URL } from "./api.js";

export interface StoreIndex {
  format: number;
  updated: string;
  builds: Array<{
    buildnumber: string;
    arch: string;
    binary: string;
    family: string;
    osname: string;
    buildHash: string;
    timestamp: number;
    file: string;
    pdbGuid: string;
    pdbAge: number;
    pdbName?: string;
    pdbAgeMsdl?: number;
    sizeOfImage?: number;
    peSha256?: string;
    /** The other arch's PDB under this identity (shared-GUID contamination
     *  pair) — excluded from namespace lists and timelines. */
    misattributed?: boolean;
    /** The true architecture of the shared PDB. */
    pdbTrueArch?: string;
  }>;
}

const cache = new Map<string, DumpDocument>();

/**
 * Where the API lives. In production the API is its own origin; in dev it is
 * the same origin as the page so vite's proxy (vite.config.ts) can answer it,
 * since the deployed API does not allow the local dev origin.
 */
const API_BASE = import.meta.env.DEV ? "" : API_URL;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `${path} failed (HTTP ${res.status})`);
  }
  return res.json() as Promise<T>;
}

export interface RvaFnDoc {
  symbol: string;
  fn: string;
  generation: string;
  runs: Array<{ from: string; to: string; rva: number; section: string | number }>;
  presence: Array<{ from: string; to: string }>;
  cSource: string;
}

export interface RvaLookupDoc {
  symbol: string;
  build: number;
  ubr: number;
  rva: number | null;
  observed?: boolean;
  interpolated?: boolean;
  resolvedFrom?: string;
  absent?: boolean;
  detail?: string;
}

export class SymbolNotFoundError extends Error {
  suggestions: string[];
  constructor(detail: string, suggestions: string[]) {
    super(detail);
    this.suggestions = suggestions;
  }
}

async function rvaFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { detail?: string; suggestions?: string[] }
      | null;
    if (res.status === 404 && body?.suggestions) {
      throw new SymbolNotFoundError(body.detail ?? "not found", body.suggestions);
    }
    throw new Error(body?.detail ?? `${path} failed (HTTP ${res.status})`);
  }
  return res.json() as Promise<T>;
}

export function loadSymbolRva(
  name: string, binary = "ntoskrnl.exe", arch = "x64",
): Promise<RvaFnDoc> {
  return rvaFetch<RvaFnDoc>(`/rva-fn?symbol=${encodeURIComponent(name)}&binary=${encodeURIComponent(binary)}&arch=${encodeURIComponent(arch)}&fmt=json`);
}

export function lookupSymbolRva(
  name: string, build: string, ubr: string, binary = "ntoskrnl.exe", arch = "x64",
): Promise<RvaLookupDoc> {
  const q = new URLSearchParams({ symbol: name, build, ubr, binary, arch });
  return rvaFetch<RvaLookupDoc>(`/rva-fn?${q.toString()}`);
}

/** The last index loadBuild saw — its buildHashes key the dump cache. */
let lastIndex: StoreIndex | null = null;

export async function loadIndex(): Promise<StoreIndex> {
  lastIndex = await getJson<StoreIndex>("/builds");
  return lastIndex;
}

export async function loadCorpusLog(): Promise<CorpusLog> {
  // dev: the live API predates /corpus-log, and an absolute URL would bypass
  // vite's proxy — fetch it same-origin so vite.config.ts can route it to
  // the local stub
  const res = await fetch(`${API_BASE}/corpus-log`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `/corpus-log failed (HTTP ${res.status})`);
  }
  return res.json() as Promise<CorpusLog>;
}

export async function loadBuild(version: string, arch = "x64", binary = "ntoskrnl.exe"): Promise<DumpDocument> {
  const key = `${binary}/${arch}/${version}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const q = new URLSearchParams({ version, arch, binary });
  // /dump is edge-cached immutable (max-age=86400) PER ACCEPT-ENCODING
  // VARIANT — after a corpus re-derive, a browser's variant entry can hold
  // the old dump for up to a day (observed: bitfield positions invisible
  // on one browser, present via curl's identity variant). The entry's
  // buildHash changes exactly when the dump content changes (rv rides the
  // hash), so pinning it to the URL makes every stale entry unreachable
  // the moment the index carries the new hash.
  const entry = lastIndex?.builds.find(
    (b) => b.binary === binary && b.arch === arch && b.buildnumber === version,
  );
  if (entry?.buildHash) q.set("bv", entry.buildHash.slice(0, 16));
  const res = await fetch(`${API_BASE}/dump?${q.toString()}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `/dump failed (HTTP ${res.status})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const doc = await decodeBundle(bytes);
  cache.set(key, doc);
  return doc;
}

/**
 * The worker streams the stored brotli bytes; Cloudflare STRIPS the
 * Content-Encoding header on Worker responses, so the browser cannot be
 * relied on to decompress — decode here. Bytes starting with '{' keep an
 * identity path for plain-JSON responses.
 */
async function decodeBundle(bytes: Uint8Array): Promise<DumpDocument> {
  if (bytes.length > 0 && bytes[0] === 0x7b) {
    return JSON.parse(new TextDecoder().decode(bytes)) as DumpDocument;
  }
  const { decompress } = await import("brotli/decompress");
  const raw = decompress(bytes);
  if (!raw) throw new Error("brotli decode failed");
  return JSON.parse(new TextDecoder().decode(raw)) as DumpDocument;
}
