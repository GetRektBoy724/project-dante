import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PdbEnvelope } from "@dante/shared";
import type { WasmEnvelope } from "../src/wasm/client.js";
import { runG6 } from "./support/g6.js";
import { asPdbEnvelope, FIXTURES, fixtureNative, fixturePdb, gateModule, wasmDecode, wasmPresent } from "./support/wasm-gate-host.js";

/**
 * WASM G6 — the real-PDB renderer gate (support/g6.ts) re-run over an
 * envelope produced by the WASM decoder instead of the CLI. The PDB is the
 * committed fixture that carries the G6 identity (10.0.28000.3614), so the
 * gate runs wherever the repo is checked out. Nothing in G6 is relaxed.
 */

const G6_PDB = "182020eb464a.pdb";
const GOLDENS = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "vergilius-goldens.json");

interface GoldenFile {
  goldens: Record<string, string>;
}

if (!wasmPresent) {
  console.warn("[wasm-g6] SKIPPED: site/public/wasm/dante-pdb.wasm is absent (run `pnpm --filter @dante/ingestion build:wasm`)");
}

it.skipIf(wasmPresent)("SKIPPED: site/public/wasm/dante-pdb.wasm is absent; run build:wasm", () => {
  expect(wasmPresent).toBe(false);
});

describe.skipIf(!wasmPresent)("G6 over a WASM-produced envelope", () => {
  const golden = JSON.parse(readFileSync(GOLDENS, "utf-8")) as GoldenFile;
  const native = fixtureNative(G6_PDB) as PdbEnvelope;
  let env: WasmEnvelope;

  beforeAll(() => {
    env = wasmDecode(gateModule(), fixturePdb(G6_PDB));
  });

  it("runs against the committed PDB that carries the G6 identity", () => {
    expect(FIXTURES).toContain(G6_PDB);
    expect(env.pdbGuid).toBe(native.pdbGuid);
    expect(env.pdbAge).toBe(native.pdbAge);
  });

  runG6(() => asPdbEnvelope(env), golden.goldens);
});
