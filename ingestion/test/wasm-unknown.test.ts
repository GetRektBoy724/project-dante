import { describe, it, expect, beforeAll } from "vitest";
import type { DanteModule } from "../src/wasm/client.js";
import { FIXTURES, fixtureNative, fixturePdb, gateModule, wasmDecode, wasmPresent } from "./support/wasm-gate-host.js";

/**
 * WASM unknown-record gate (c): a spike in the unknown-leaf counter is the
 * standing alarm that the pdb crate is stale. The WASM decoder must count
 * exactly what the native CLI counts on every committed fixture, and every
 * committed fixture must be at zero — a non-zero count on a committed
 * fixture fails rather than being pinned as "expected".
 */

function unknownCount(env: { records: { kind: string }[] }): number {
  return env.records.filter((r) => r.kind === "unknown").length;
}

if (!wasmPresent) {
  console.warn("[wasm-unknown] SKIPPED: site/public/wasm/dante-pdb.wasm is absent (run `pnpm --filter @dante/ingestion build:wasm`)");
}

it.skipIf(wasmPresent)("SKIPPED: site/public/wasm/dante-pdb.wasm is absent; run build:wasm", () => {
  expect(wasmPresent).toBe(false);
});

describe.skipIf(!wasmPresent)("WASM unknown-record count", () => {
  let mod: DanteModule;
  beforeAll(() => {
    mod = gateModule();
  });

  for (const name of FIXTURES) {
    it(`${name}: unknown count equals native and is zero`, () => {
      const wasm = unknownCount(wasmDecode(mod, fixturePdb(name)));
      const native = unknownCount(fixtureNative(name) as { records: { kind: string }[] });
      expect(wasm).toBe(native);
      expect(wasm).toBe(0);
    }, 120_000);
  }
});
