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

export async function loadIndex(): Promise<StoreIndex> {
  // types=0: the inverted type index is ~25MB and the site does not use it
  return getJson<StoreIndex>("/builds?types=0");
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
