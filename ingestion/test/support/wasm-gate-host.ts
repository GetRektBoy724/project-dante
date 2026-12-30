import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import type { PdbEnvelope } from "@dante/shared";
import { assemble, instantiateModule, type DanteModule, type WasmEnvelope } from "../../src/wasm/client.js";

/**
 * Node-side plumbing shared by the four WASM gate tests
 * (wasm-parity / wasm-g6 / wasm-unknown / wasm-sample). The client under
 * test (`src/wasm/client.ts`) stays DOM-free; everything that needs Node
 * (spawning the native CLI, reading the cache) lives here.
 *
 * The gates are driven by the staged artifact site/public/wasm/dante-pdb.wasm
 * (gitignored; `pnpm build:wasm` produces it) and skip with a warning when
 * it is absent, so a fresh clone without the Rust toolchain stays green.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
// cargo names the binary dante-pdb.exe on Windows and dante-pdb elsewhere
export const CLI = join(ROOT, "ingestion", "rust-cli", "target", "release", `dante-pdb${process.platform === "win32" ? ".exe" : ""}`);
export const WASM = join(ROOT, "site", "public", "wasm", "dante-pdb.wasm");
export const CACHE = join(ROOT, "data", "pdb-cache");
export const PDB_FIXTURES = join(ROOT, "shared", "test", "fixtures", "pdb");

export const wasmPresent = existsSync(WASM);
export const cachePresent = existsSync(CACHE) && readdirSync(CACHE).some((name) => name.endsWith(".pdb"));

export const FIXTURES: readonly string[] = [
  "abf685432502.pdb", // largest cached PDB: ntoskrnl.exe x64 10.0.22621.3672
  "2e2078551e5e.pdb", // largest ntoskrnl.exe arm64 PDB
  "182020eb464a.pdb", // carries the G6 identity: ntoskrnl.exe x64 10.0.28000.3614
  "03459a542f8a.pdb", // smallest type-bearing PDB: fltmgr.sys arm64
  "ddcf616cc7fc.pdb", // smallest symbols-only PDB: ci.dll x64
];

export function gateModule(): DanteModule {
  return instantiateModule(new Uint8Array(readFileSync(WASM)));
}

export function fixturePdb(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(PDB_FIXTURES, name)));
}

/** The native CLI envelope committed beside a fixture PDB (`<pdb stem>.json.gz`). */
export function fixtureNative(name: string): unknown {
  return JSON.parse(gunzipSync(readFileSync(join(PDB_FIXTURES, `${name.slice(0, -".pdb".length)}.json.gz`))).toString("utf-8"));
}

/** Runs the native CLI (the regression oracle: it built the corpus). */
export function nativeEnvelope(pdbPath: string): unknown {
  const res = spawnSync(CLI, [pdbPath], { maxBuffer: 1024 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`native CLI failed for ${pdbPath}: ${res.stderr.toString()}`);
  return JSON.parse(res.stdout.toString("utf-8"));
}

/** One copy in, three decodes, one free: the per-file product path. */
export function wasmDecode(mod: DanteModule, bytes: Uint8Array): WasmEnvelope {
  const d = mod.decode(bytes);
  return assemble(d.types, d.publics);
}

/** JSON with object keys sorted at every depth, so key order never decides parity. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

/**
 * The shared `PdbEnvelope` type declares `publics[].section` as a string,
 * but the CLI (and therefore the store's buildHash inputs) carry the
 * section NUMBER. The bridge keeps the number untouched, exactly as
 * ingest-binary.ts does with `JSON.parse(...) as PdbEnvelope`.
 */
export function asPdbEnvelope(env: WasmEnvelope): PdbEnvelope {
  return env as unknown as PdbEnvelope;
}
