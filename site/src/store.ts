/**
 * Site store client — reads the corpus from the API, which serves it out of
 * R2. Decoded builds are cached in memory for the session.
 */
import type { DumpDocument } from "@dante/shared";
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
  }>;
}

const cache = new Map<string, DumpDocument>();

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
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
  const res = await fetch(`${API_URL}${path}`);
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

export function loadSymbolRva(name: string, binary = "ntoskrnl.exe"): Promise<RvaFnDoc> {
  return rvaFetch<RvaFnDoc>(`/rva-fn?symbol=${encodeURIComponent(name)}&binary=${encodeURIComponent(binary)}&fmt=json`);
}

export function lookupSymbolRva(
  name: string, build: string, ubr: string, binary = "ntoskrnl.exe",
): Promise<RvaLookupDoc> {
  const q = new URLSearchParams({ symbol: name, build, ubr, binary });
  return rvaFetch<RvaLookupDoc>(`/rva-fn?${q.toString()}`);
}

export async function loadIndex(): Promise<StoreIndex> {
  return getJson<StoreIndex>("/builds");
}

export async function loadBuild(version: string, arch = "x64", binary = "ntoskrnl.exe"): Promise<DumpDocument> {
  const key = `${binary}/${arch}/${version}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const q = new URLSearchParams({ version, arch, binary });
  const doc = await getJson<DumpDocument>(`/dump?${q.toString()}`);
  cache.set(key, doc);
  return doc;
}
