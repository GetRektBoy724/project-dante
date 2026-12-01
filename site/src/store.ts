/**
 * Site store client — fetches the bundled store (public/store, copied from
 * data/store at build time), decompresses brotli in-browser, caches decoded
 * docs. The DumpAdapter + TypeDiffer from @dante/shared run client-side:
 * the deployed site is fully static, no worker required for v1.
 */
import wasmPromise from "brotli-dec-wasm";
import type { DumpDocument } from "@dante/shared";

type BrotliModule = Awaited<typeof wasmPromise>;
let brotli: BrotliModule | undefined;

async function ensureBrotli(): Promise<BrotliModule> {
  if (!brotli) brotli = await wasmPromise;
  return brotli;
}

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
  types: Record<string, Record<string, string[]>>;
}

const cache = new Map<string, DumpDocument>();

export async function loadIndex(): Promise<StoreIndex> {
  const res = await fetch("store/index.json");
  if (!res.ok) throw new Error(`index fetch failed: ${res.status}`);
  return res.json() as Promise<StoreIndex>;
}

export async function loadBuild(version: string, arch = "x64", binary = "ntoskrnl.exe"): Promise<DumpDocument> {
  const key = `${binary}/${arch}/${version}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const mod = await ensureBrotli();
  const res = await fetch(`store/dumps/${binary}/${arch}/${version}.json.br`);
  if (!res.ok) throw new Error(`bundle fetch failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // Some servers (vite preview, some CDNs) serve .br with Content-Encoding:
  // br, so the browser already decompressed it — the bytes arrive as plain
  // JSON. Others serve it opaque. Sniff: plain JSON starts with '{' (0x7b);
  // our brotli bundles start with 0xcb.
  const json =
    bytes.length > 0 && bytes[0] === 0x7b
      ? new TextDecoder().decode(bytes)
      : new TextDecoder().decode(mod.decompress(bytes));
  const doc = JSON.parse(json) as DumpDocument;
  cache.set(key, doc);
  return doc;
}
