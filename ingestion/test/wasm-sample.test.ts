import { describe, it, expect, beforeAll } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RENDERER_VERSION } from "@dante/shared";
import type { BuildMeta, DumpDocument } from "@dante/shared";
import type { DanteModule } from "../src/wasm/client.js";
import { buildDumpDocument } from "../src/storage/dump.js";
import { asPdbEnvelope, CACHE, cachePresent, canonical, gateModule, nativeEnvelope, wasmDecode, wasmPresent } from "./support/wasm-gate-host.js";

/**
 * WASM sample gate (d): over the deterministic gate sample
 * (test/fixtures/wasm-sample.json, written by scripts/wasm-sample.ts), for
 * every sampled PDB that is present in data/pdb-cache:
 *   1. WASM vs native CLI parity (canonical JSON), and
 *   2. buildDumpDocument(wasmEnvelope, indexEntry).buildHash equals the
 *      buildHash the store recorded for that build — proving a dump
 *      re-derived in the browser is the dump the corpus already publishes.
 *
 * The hash mixes RENDERER_VERSION; the index entry carries the renderer
 * version it was built with (`rv`), so the comparison reconciles rv.
 *
 * data/pdb-cache is gitignored (GBs). Without it the gate skips and says
 * so; with it, fewer than 10 resolved samples FAILS (a silent shrink would
 * hollow the gate out).
 */

const SAMPLE = join(import.meta.dirname, "fixtures", "wasm-sample.json");

interface SampleEntry {
  file: string;
  bytes: number;
  build: BuildMeta & { buildHash: string; rv: number };
}

interface SampleFile {
  sample: SampleEntry[];
}

const resolved = cachePresent
  ? (JSON.parse(readFileSync(SAMPLE, "utf-8")) as SampleFile).sample.filter((e) => existsSync(join(CACHE, e.file)))
  : [];

if (!wasmPresent) {
  console.warn("[wasm-sample] SKIPPED: site/public/wasm/dante-pdb.wasm is absent (run `pnpm --filter @dante/ingestion build:wasm`)");
}
if (wasmPresent && !cachePresent) {
  console.warn("[wasm-sample] SKIPPED: data/pdb-cache is absent; WASM-vs-native parity and buildHash equality over the gate sample were not checked");
}

/** buildDumpDocument's canonical hash, with the renderer version substituted. */
function hashWithRv(doc: DumpDocument, schemaVersion: number, rv: number): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        t: doc.types.map((t) => [t.name, t.kind, t.sizeof, t.data]),
        s: doc.symbols.map((s) => [s.name, s.rva, s.section]),
        g: doc.pdbGuid,
        a: doc.pdbAge,
        v: schemaVersion,
        rv,
      }),
    )
    .digest("hex");
}

it.skipIf(wasmPresent && cachePresent)("SKIPPED: the WASM artifact or data/pdb-cache is absent", () => {
  expect(wasmPresent && cachePresent).toBe(false);
});

describe.skipIf(!wasmPresent || !cachePresent)("WASM sample gate (parity + buildHash over data/pdb-cache)", () => {
  it("resolves at least 10 sampled PDBs from the cache", () => {
    expect(resolved.length).toBeGreaterThanOrEqual(10);
    });

  let mod: DanteModule;
  beforeAll(() => {
    mod = gateModule();
  });

  for (const entry of resolved) {
    it(`${entry.file} (${entry.build.binary}/${entry.build.arch} ${entry.build.buildnumber}): parity + buildHash`, () => {
      const pdbPath = join(CACHE, entry.file);
      const wasm = wasmDecode(mod, new Uint8Array(readFileSync(pdbPath)));
      expect(canonical(wasm)).toBe(canonical(nativeEnvelope(pdbPath)));

      const doc = buildDumpDocument(asPdbEnvelope(wasm), entry.build);
      const hash = entry.build.rv === RENDERER_VERSION ? doc.buildHash : hashWithRv(doc, wasm.schemaVersion, entry.build.rv);
      expect(hash).toBe(entry.build.buildHash);
    }, 900_000);
  }
});
