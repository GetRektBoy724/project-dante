import { describe, it, expect } from "vitest";
import { matchCorpus } from "../src/inspect/match.js";
import type { Extraction } from "../src/inspect/match.js";
import type { StoreIndex } from "../src/store.js";

function build(
  buildnumber: string,
  arch: string,
  pdbGuid: string,
  pdbAge: number,
  extra: Partial<StoreIndex["builds"][number]> = {},
): StoreIndex["builds"][number] {
  return {
    buildnumber,
    arch,
    binary: "ntoskrnl.exe",
    family: "Windows 11",
    osname: "24H2",
    buildHash: "hash-" + buildnumber,
    timestamp: 0,
    file: "dumps/ntoskrnl.exe/" + arch + "/" + buildnumber + ".json.br",
    pdbGuid,
    pdbAge,
    ...extra,
  };
}

const GUID = "72c69e72-6c64-8bc1-8257-af38fa78a2f2";

function index(builds: StoreIndex["builds"]): StoreIndex {
  return { format: 1, updated: "2026-01-01T00:00:00.000Z", builds };
}

describe("matchCorpus", () => {
  it("matches exact guid + age + arch", () => {
    const b = build("10.0.26100.9168", "x64", GUID, 6);
    const ext: Extraction = { guid: GUID, age: 6, arch: "x64" };
    const m = matchCorpus(ext, index([b]));
    expect(m.exact).toBe(b);
    expect(m.guidOnly).toEqual([b]);
  });

  it("compares guid case-insensitively", () => {
    const b = build("10.0.26100.9168", "x64", GUID, 6);
    const m = matchCorpus({ guid: GUID.toUpperCase(), age: 6, arch: "x64" }, index([b]));
    expect(m.exact).toBe(b);
  });

  it("never returns a nearest build: same guid, different age is not exact", () => {
    const b = build("10.0.26100.9168", "x64", GUID, 7);
    const m = matchCorpus({ guid: GUID, age: 6, arch: "x64" }, index([b]));
    expect(m.exact).toBeNull();
    expect(m.guidOnly).toEqual([b]);
  });

  it("matches on the PDB's own age, not the symbol server's URL age", () => {
    // a real corpus entry: the file's age is 6 while msdl's URL says 1
    const b = build("10.0.28000.3614", "x64", GUID, 6, { pdbAgeMsdl: 1 });
    expect(matchCorpus({ guid: GUID, age: 6, arch: "x64" }, index([b])).exact).toBe(b);
    expect(matchCorpus({ guid: GUID, age: 1, arch: "x64" }, index([b])).exact).toBeNull();
  });

  it("picks only the machine-matching arch for a shared-GUID pair", () => {
    const x64 = build("10.0.26100.9168", "x64", GUID, 6);
    const arm64 = build("10.0.26100.9168", "arm64", GUID, 6, { misattributed: true, pdbTrueArch: "x64" });
    const idx = index([x64, arm64]);
    expect(matchCorpus({ guid: GUID, age: 6, arch: "x64" }, idx).exact).toBe(x64);
    expect(matchCorpus({ guid: GUID, age: 6, arch: "arm64" }, idx).exact).toBe(arm64);
    const m = matchCorpus({ guid: GUID, age: 6, arch: "x64" }, idx);
    expect(m.guidOnly).toEqual([x64, arm64]);
  });

  it("returns exact null when the arch is unknown and the guid+age is ambiguous", () => {
    const x64 = build("10.0.26100.9168", "x64", GUID, 6);
    const arm64 = build("10.0.26100.9168", "arm64", GUID, 6);
    const m = matchCorpus({ guid: GUID, age: 6, arch: null }, index([x64, arm64]));
    expect(m.exact).toBeNull();
    expect(m.guidOnly).toEqual([x64, arm64]);
  });

  it("returns the unique build when the arch is unknown but the guid+age is unique", () => {
    const x64 = build("10.0.26100.9168", "x64", GUID, 6);
    const m = matchCorpus({ guid: GUID, age: 6, arch: null }, index([x64]));
    expect(m.exact).toBe(x64);
  });

  it("never matches when age is null", () => {
    const b = build("10.0.26100.9168", "x64", GUID, 6);
    const m = matchCorpus({ guid: GUID, age: null, arch: "x64" }, index([b]));
    expect(m.exact).toBeNull();
    expect(m.guidOnly).toEqual([b]);
  });

  it("does not match a different guid", () => {
    const b = build("10.0.26100.9168", "x64", "00000000-0000-0000-0000-000000000000", 6);
    const m = matchCorpus({ guid: GUID, age: 6, arch: "x64" }, index([b]));
    expect(m.exact).toBeNull();
    expect(m.guidOnly).toEqual([]);
  });

  it("does not match a different arch for the same guid+age", () => {
    const arm64 = build("10.0.26100.9168", "arm64", GUID, 6);
    const m = matchCorpus({ guid: GUID, age: 6, arch: "x64" }, index([arm64]));
    expect(m.exact).toBeNull();
    expect(m.guidOnly).toEqual([arm64]);
  });
});
