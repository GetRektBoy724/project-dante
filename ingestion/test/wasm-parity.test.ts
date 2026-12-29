import { describe, it, expect, beforeAll } from "vitest";
import type { DanteModule } from "../src/wasm/client.js";
import { canonical, FIXTURES, fixtureNative, fixturePdb, gateModule, wasmDecode, wasmPresent } from "./support/wasm-gate-host.js";

/**
 * WASM parity gate (a): on every COMMITTED fixture PDB
 * (shared/test/fixtures/pdb), the envelope assembled from the WASM decoder
 * deep-equals the native CLI output stored beside it. Compared as canonical
 * JSON — keys sorted at every depth — because the CLI's `json!` sorts keys
 * and the WASM host builds its object in its own order.
 *
 * The CLI built the corpus, so it is the regression oracle: any divergence
 * means the wasm32 build of the decoder decodes differently from native.
 */

if (!wasmPresent) {
  console.warn("[wasm-parity] SKIPPED: site/public/wasm/dante-pdb.wasm is absent (run `pnpm --filter @dante/ingestion build:wasm`)");
}

it.skipIf(wasmPresent)("SKIPPED: site/public/wasm/dante-pdb.wasm is absent; run build:wasm", () => {
  expect(wasmPresent).toBe(false);
});

describe.skipIf(!wasmPresent)("WASM parity on committed fixtures", () => {
  let mod: DanteModule;
  beforeAll(() => {
    mod = gateModule();
  });

  it("commits at least the four mandated fixture classes", () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(4);
    expect(FIXTURES).toContain("abf685432502.pdb");
    expect(FIXTURES).toContain("ddcf616cc7fc.pdb");
  });

  for (const name of FIXTURES) {
    it(`${name}: assemble(decodeTypes, decodePublics) deep-equals the native CLI`, () => {
      const wasm = wasmDecode(mod, fixturePdb(name));
      const native = fixtureNative(name);
      expect(canonical(wasm)).toBe(canonical(native));
    }, 120_000);
  }
});
