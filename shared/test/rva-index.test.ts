import { describe, it, expect } from "vitest";
import {
  markAbsent,
  newAccumulator,
  observe,
  seal,
  symbolKeyFromDigest,
  toHistory,
  type RunAccumulator,
} from "../src/rva-index.js";
import {
  RvaMeta,
  SymbolHistory,
  type SymbolHistory as History,
} from "../src/schema/rva-index.js";

// build + UBR embedded: ubr = 0 is a real build (Windows 10 1607 RTM), not
// a missing value — version ordering must treat it as such
const BUILDS = [
  "10.0.14393.0",
  "10.0.14393.2363",
  "10.0.14393.3866",
  "10.0.14393.5921",
  "10.0.14393.9685",
];
const SECTIONS = [".text", ".rdata"];

type Obs = { rva: number; section: number } | null;

function drive(values: Obs[]): History {
  const st: RunAccumulator = newAccumulator();
  values.forEach((v, bi) => {
    if (v) observe(st, bi, v.rva, v.section);
    else markAbsent(st, bi);
  });
  seal(st, values.length - 1);
  return toHistory(st, BUILDS, SECTIONS, "Symbol", "gen-1");
}

describe("rva run accumulation", () => {
  it("collapses a constant symbol into one run and one presence interval", () => {
    const h = drive(Array.from({ length: 5 }, () => ({ rva: 0x1000, section: 0 })));
    expect(h.r).toEqual([{ from: BUILDS[0], to: BUILDS[4], rva: 0x1000, section: ".text" }]);
    expect(h.p).toEqual([{ from: BUILDS[0], to: BUILDS[4] }]);
  });

  it("never merges runs across an absence gap, even at equal RVA", () => {
    const h = drive([
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
      null,
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
    ]);
    expect(h.r).toEqual([
      { from: BUILDS[0], to: BUILDS[1], rva: 0x1000, section: ".text" },
      { from: BUILDS[3], to: BUILDS[4], rva: 0x1000, section: ".text" },
    ]);
    expect(h.p).toEqual([
      { from: BUILDS[0], to: BUILDS[1] },
      { from: BUILDS[3], to: BUILDS[4] },
    ]);
  });

  it("treats a section change as metadata, not a run boundary", () => {
    const h = drive([
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 1 },
      { rva: 0x1000, section: 1 },
      { rva: 0x1000, section: 1 },
    ]);
    expect(h.r).toEqual([{ from: BUILDS[0], to: BUILDS[4], rva: 0x1000, section: ".text" }]);
    expect(h.p).toEqual([{ from: BUILDS[0], to: BUILDS[4] }]);
  });

  it("starts a second run when the RVA changes across an absence", () => {
    const h = drive([
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
      null,
      { rva: 0x2000, section: 0 },
      { rva: 0x2000, section: 0 },
    ]);
    expect(h.r.map((r) => r.rva)).toEqual([0x1000, 0x2000]);
    expect(h.r[1]!.from).toBe(BUILDS[3]);
  });

  it("keeps a mid-corpus first appearance out of the earlier builds", () => {
    const h = drive([
      null,
      null,
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
      { rva: 0x1000, section: 0 },
    ]);
    expect(h.r).toEqual([{ from: BUILDS[2], to: BUILDS[4], rva: 0x1000, section: ".text" }]);
    expect(h.p).toEqual([{ from: BUILDS[2], to: BUILDS[4] }]);
  });

  it("carries RVA 0 as a legitimate value", () => {
    const h = drive(Array.from({ length: 5 }, () => ({ rva: 0, section: 0 })));
    expect(h.r[0]!.rva).toBe(0);
    expect(SymbolHistory.safeParse(h).success).toBe(true);
  });

  it("stores numeric PE section indices, the corpus representation", () => {
    const st: RunAccumulator = newAccumulator();
    const sections: Array<string | number> = [1, 5];
    observe(st, 0, 0x1000, 0);
    observe(st, 1, 0x1000, 1);
    seal(st, 1);
    const h = toHistory(st, BUILDS.slice(0, 2), sections, "X", "gen");
    expect(h.r[0]!.section).toBe(1);
    expect(SymbolHistory.safeParse(h).success).toBe(true);
  });

  it("serializes deterministically (fixed key order, same bytes)", () => {
    const obs: Obs[] = [
      { rva: 1, section: 0 },
      null,
      { rva: 2, section: 1 },
      null,
      { rva: 2, section: 1 },
    ];
    const a = JSON.stringify(drive(obs));
    const b = JSON.stringify(drive(obs));
    expect(a).toBe(b);
    expect(a.indexOf('"n"')).toBeLessThan(a.indexOf('"g"'));
    expect(a.indexOf('"g"')).toBeLessThan(a.indexOf('"r"'));
    expect(a.indexOf('"r"')).toBeLessThan(a.indexOf('"p"'));
  });

  it("validates the stored shape", () => {
    const h = drive([{ rva: 1, section: 0 }]);
    expect(SymbolHistory.safeParse(h).success).toBe(true);
    expect(SymbolHistory.safeParse({ n: "", g: "x", r: [], p: [] }).success).toBe(false);
    expect(SymbolHistory.safeParse({ n: "x", g: "x", r: [{ from: "a", to: "b", rva: -1, section: ".t" }], p: [] }).success).toBe(false);
  });
});

describe("symbol object keys", () => {
  it("truncates a SHA-256 digest to 16 bytes of lowercase hex", () => {
    const digest = new Uint8Array(32).fill(0xab);
    expect(symbolKeyFromDigest(digest)).toBe("ab".repeat(16));
  });
});

describe("meta", () => {
  it("validates derived stability metrics", () => {
    const meta = {
      format: 1,
      generation: "2026-12-04T00:00:00.000Z",
      binary: "ntoskrnl.exe",
      arch: "x64",
      builds: 1103,
      symbols: 78873,
      runs: 21296417,
      stable: {
        rvaConstantWhereverPresent: 617,
        onePresentRun: 607,
        rvaConstantSinglePresenceInterval: 81,
        constantFromFirstAppearance: 72,
        presentInAllBuildsAndConstant: 0,
      },
    };
    expect(RvaMeta.safeParse(meta).success).toBe(true);
    expect(RvaMeta.safeParse({ ...meta, runs: -1 }).success).toBe(false);
  });
});
