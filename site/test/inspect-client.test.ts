import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runInspect } from "../src/inspect/worker.js";
import { FILE_CAP_BYTES, type WorkerMessage } from "../src/inspect/protocol.js";
import type { Identification } from "../src/inspect/identify.js";

/**
 * Drives the pure `runInspect` against the real WASM artifact and the
 * committed PDB fixtures. No Worker here: Node has none, and `runInspect`
 * was written so that everything but the `self.onmessage` harness is testable.
 */

const WASM = join(import.meta.dirname, "..", "public", "wasm", "dante-pdb.wasm");
const FIXTURES = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "pdb");
const wasmPresent = existsSync(WASM);

if (!wasmPresent) {
  console.warn("[inspect-client] SKIPPED: site/public/wasm/dante-pdb.wasm is absent (run `pnpm --filter @dante/ingestion build:wasm`)");
}

it.skipIf(wasmPresent)("SKIPPED: the WASM artifact is absent", () => {
  expect(wasmPresent).toBe(false);
});

function wasmBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(WASM));
}

function fixture(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(join(FIXTURES, name)));
}

function collect(bytes: Uint8Array, hooks?: Parameters<typeof runInspect>[3]): WorkerMessage[] {
  const messages: WorkerMessage[] = [];
  runInspect(wasmBytes(), bytes, (m) => messages.push(m), hooks);
  return messages;
}

/** Collapses consecutive repeats: [a, a, b, a] -> "a,b,a". */
function order(messages: WorkerMessage[]): string {
  return messages
    .map((m) => (m.type === "stage" ? `stage(${m.stage})` : m.type))
    .filter((t, i, all) => t !== all[i - 1])
    .join(",");
}

describe.skipIf(!wasmPresent)("runInspect (pure, real wasm)", () => {
  it("posts identify, stage(types), types, stage(publics), publics, done for a type-bearing PDB", () => {
    const messages = collect(fixture("03459a542f8a.pdb"));

    expect(order(messages)).toBe("identify,stage(types),types,stage(publics),publics,done");

    const identify = messages.find((m) => m.type === "identify");
    expect(identify).toMatchObject({
      type: "identify",
      identification: { kind: "pdb", machine: 0xaa64, guid: "2a7bc88c-dcb6-2516-5792-1703f3db57bb" },
    });

    const types = messages.find((m) => m.type === "types");
    const done = messages.find((m) => m.type === "done");
    const typesCounts = messages.flatMap((m) => (m.type === "stage" && m.stage === "types" ? [m.count] : []));
    expect(typesCounts.length).toBeGreaterThan(0);
    expect(typesCounts.every((count, i) => count > 0 && (i === 0 || count > typesCounts[i - 1]!))).toBe(true);
    expect(types?.type === "types" && types.envelope.records.length).toBe(2155);
    expect(done?.type === "done" && done.envelope.records.length).toBeGreaterThan(0);
    expect(done?.type === "done" && done.envelope.publics.length).toBe(1740);
  });

  it("posts an empty types part, no types progress, and a done envelope for a symbols-only PDB", () => {
    // the decoder reports types progress every 256 records, so an empty
    // types stage produces no stage message at all
    const messages = collect(fixture("ddcf616cc7fc.pdb"));

    expect(order(messages)).toBe("identify,types,stage(publics),publics,done");
    const done = messages.find((m) => m.type === "done");
    expect(done?.type === "done" && done.envelope.records).toEqual([]);
    expect(done?.type === "done" && done.envelope.publics.length).toBe(1268);
  });

  it("ends in an error and never done for a truncated PDB", () => {
    const messages = collect(fixture("03459a542f8a.pdb").slice(0, 64 * 1024));

    expect(messages.some((m) => m.type === "done")).toBe(false);
    const last = messages.at(-1);
    expect(last?.type).toBe("error");
    expect(messages.at(-2)?.type).not.toBe("error");
  });

  it("refuses an x86 PDB before decoding anything", () => {
    const messages = collect(fixture("03459a542f8a.pdb"), {
      identify: () => ({ kind: "pdb", guid: "g", age: 1, machine: 0x014c, declaredTypes: 1 }),
    });

    expect(messages.map((m) => m.type)).toEqual(["identify", "error"]);
    expect(messages[1]).toMatchObject({ type: "error", code: "refused-x86" });
  });

  it("refuses a file over the cap before touching the decoder", () => {
    const identify = vi.fn<() => Identification>();
    const messages = collect(new Uint8Array(FILE_CAP_BYTES + 1), { identify });

    expect(messages).toEqual([
      { type: "error", code: "refused-too-large", detail: expect.any(String) },
    ]);
    expect(identify).not.toHaveBeenCalled();
  });

  it("turns random bytes into an error instead of throwing", () => {
    // deterministic pseudo-random bytes that do not start with "MZ"
    const bytes = new Uint8Array(4096);
    let x = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      bytes[i] = x >>> 24;
    }
    bytes[0] = 0x12;

    const messages = collect(bytes);

    expect(messages.some((m) => m.type === "done")).toBe(false);
    const last = messages.at(-1);
    expect(last?.type === "error" ? last.code : undefined).toBe("not-a-pdb");
  });

  it("turns an unusable wasm module into an error instead of throwing", () => {
    const messages: WorkerMessage[] = [];
    runInspect(new Uint8Array(16), fixture("ddcf616cc7fc.pdb"), (m) => messages.push(m));

    expect(messages.at(-1)).toMatchObject({ type: "error", code: "corrupt" });
  });
});

describe("file cap", () => {
  it("matches site/test/inspect-budgets.json", () => {
    const budgets = JSON.parse(readFileSync(join(import.meta.dirname, "inspect-budgets.json"), "utf-8")) as { fileCapBytes: number };
    expect(FILE_CAP_BYTES).toBe(budgets.fileCapBytes);
  });
});
