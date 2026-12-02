import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions } from "../src/version.js";
import {
  appendState,
  fieldHistoriesFromStates,
  generateIndexPseudocode,
  layoutSignature,
  selectFields,
  stateAt,
  statesInRange,
  type TimelineIndex,
} from "../src/timeline-index.js";
import { DumpAdapter } from "../src/diff/DumpAdapter.js";
import { timeline } from "../src/diff/TimelineDiffer.js";

const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const TL = join(import.meta.dirname, "..", "..", "data", "timelines", "ntoskrnl.exe", "x64");

describe("version ordering", () => {
  it("orders numerically, not lexicographically", () => {
    // the bug this guards: "…863" sorts AFTER "…8521" as text
    expect(compareVersions("10.0.26100.863", "10.0.26100.8521")).toBeLessThan(0);
    expect(compareVersions("10.0.26100.8521", "10.0.26100.863")).toBeGreaterThan(0);
    expect(compareVersions("10.0.26100.5", "10.0.28000.1")).toBeLessThan(0);
    expect(compareVersions("10.0.28000.1575", "10.0.26100.9974")).toBeGreaterThan(0);
    expect(compareVersions("10.0.26100.1", "10.0.26100.1")).toBe(0);
  });
});

describe("change points", () => {
  const base = { from: "10.0.26100.1", sizeof: 16, fields: { A: 0, B: 8 } };

  it("stores a state only when the layout changed", () => {
    const idx: TimelineIndex = { type: "T", binary: "b", arch: "x64", states: [] };
    expect(appendState(idx, base)).toBe(true);
    // identical layout in a later build: inherits, nothing stored
    expect(appendState(idx, { ...base, from: "10.0.26100.2" })).toBe(false);
    expect(idx.states).toHaveLength(1);
    // a moved field IS a change
    expect(appendState(idx, { from: "10.0.26100.3", sizeof: 16, fields: { A: 0, B: 16 } })).toBe(true);
    expect(idx.states).toHaveLength(2);
  });

  it("treats a size change as a change", () => {
    const idx: TimelineIndex = { type: "T", binary: "b", arch: "x64", states: [] };
    appendState(idx, base);
    expect(appendState(idx, { ...base, from: "x", sizeof: 24 })).toBe(true);
  });

  it("is order-insensitive in the signature", () => {
    expect(layoutSignature({ sizeof: 8, fields: { A: 0, B: 4 } })).toBe(
      layoutSignature({ sizeof: 8, fields: { B: 4, A: 0 } }),
    );
  });
});

describe("index lookup", () => {
  const idx: TimelineIndex = {
    type: "T",
    binary: "b",
    arch: "x64",
    states: [
      { from: "10.0.26100.1", sizeof: 16, fields: { A: 0 } },
      { from: "10.0.26100.9", sizeof: 16, fields: { A: 4 } },
      { from: "10.0.28000.1", sizeof: 16, fields: { A: 8 } },
    ],
  };

  it("inherits the state at or before a build", () => {
    expect(stateAt(idx, "10.0.26100.1")!.fields.A).toBe(0);
    // a build that is not a change point inherits the one before it
    expect(stateAt(idx, "10.0.26100.5")!.fields.A).toBe(0);
    expect(stateAt(idx, "10.0.26100.9")!.fields.A).toBe(4);
    expect(stateAt(idx, "10.0.28000.99")!.fields.A).toBe(8);
    expect(stateAt(idx, "10.0.26100.0")).toBeNull();
  });

  it("returns the states covering a range, including the opening one", () => {
    const states = statesInRange(idx, "10.0.26100.5", "10.0.28000.1");
    expect(states.map((s) => s.from)).toEqual([
      "10.0.26100.1", // in effect when the range opens
      "10.0.26100.9",
      "10.0.28000.1",
    ]);
  });

  it("selects a whitelist or every field", () => {
    const states = idx.states;
    expect(selectFields(states, ["A"])).toEqual(["A"]);
    expect(selectFields(states, null)).toEqual(["A"]);
  });

  it("reports a field absent from a state as null, not zero", () => {
    const withGap: TimelineIndex = {
      ...idx,
      states: [
        { from: "10.0.26100.1", sizeof: 16, fields: { A: 0 } },
        { from: "10.0.26100.9", sizeof: 16, fields: { A: 4, New: 12 } },
      ],
    };
    const [h] = fieldHistoriesFromStates(withGap.states, ["New"]);
    expect(h!.points.map((p) => p.offset)).toEqual([null, 12]);
  });
});

describe("pseudocode from an index", () => {
  it("collapses a field that never moved to a constant", () => {
    const states = [
      { from: "10.0.26100.1", sizeof: 16, fields: { A: 4 } },
      { from: "10.0.28000.1", sizeof: 16, fields: { A: 4 } },
    ];
    const out = generateIndexPseudocode("_T", states, ["A"]);
    expect(out).toContain("constant across this range");
    expect(out).not.toContain("WINVER_AT_LEAST");
  });

  it("describes the requested range, not the last change point", () => {
    // the bug this guards: states are change points, so the newest one starts
    // BEFORE the range end, and the header claimed the range ended there
    const states = [
      { from: "10.0.26100.863", sizeof: 2112, fields: { A: 0 } },
      { from: "10.0.28000.1575", sizeof: 2112, fields: { A: 4 } },
    ];
    const out = generateIndexPseudocode("_EPROCESS", states, ["A"], {
      from: "10.0.26100.863",
      to: "10.0.28000.3614",
      builds: 78,
    });
    expect(out).toContain("//   range: 10.0.26100.863 -> 10.0.28000.3614, 78 builds");
    expect(out).not.toContain("10.0.28000.1575\n");
  });

  it("emits one branch per change point, newest first", () => {
    const states = [
      { from: "10.0.26100.1", sizeof: 16, fields: { A: 0 } },
      { from: "10.0.26100.9", sizeof: 16, fields: { A: 4 } },
      { from: "10.0.28000.1", sizeof: 16, fields: { A: 8 } },
    ];
    const out = generateIndexPseudocode("_T", states, ["A"]);
    const branches = out.split("\n").filter((l) => /WINVER_AT_LEAST\(\d/.test(l));
    expect(branches).toEqual([
      "    if (WINVER_AT_LEAST(28000, 1)) return 0x8;",
      "    else if (WINVER_AT_LEAST(26100, 9)) return 0x4;",
      "    else if (WINVER_AT_LEAST(26100, 1)) return 0x0;",
    ]);
  });
});

describe("the real index equals the full-dump walk", () => {
  // the whole point of the index: same answer, 1/100th the CPU
  const index = JSON.parse(readFileSync(join(TL, "_EPROCESS.json"), "utf-8")) as TimelineIndex;

  it("covers the corpus in change points", () => {
    expect(index.type).toBe("_EPROCESS");
    expect(index.states.length).toBeGreaterThan(1);
    // far fewer states than builds published
    expect(index.states.length).toBeLessThan(20);
  });

  it("stateAt agrees with reading the build's own dump", () => {
    const covered = JSON.parse(readFileSync(join(TL, "covered.json"), "utf-8")) as string[];
    const version = covered[Math.floor(covered.length / 2)]!;
    const fromIndex = stateAt(index, version)!;

    const { brotliDecompressSync } = require("node:zlib") as typeof import("node:zlib");
    const dump = JSON.parse(
      brotliDecompressSync(
        readFileSync(join(STORE, "dumps", "ntoskrnl.exe", "x64", `${version}.json.br`)),
      ).toString("utf-8"),
    ) as { types: Array<{ name: string; sizeof: number; data: Array<{ name: string; offset: number }> }> };
    const t = dump.types.find((x) => x.name === "_EPROCESS")!;

    expect(fromIndex.sizeof).toBe(t.sizeof);
    for (const row of t.data) {
      expect(fromIndex.fields[row.name], `${row.name} @ ${version}`).toBe(row.offset);
    }
  });

  it("field histories match a full walk over the same builds", () => {
    const covered = JSON.parse(readFileSync(join(TL, "covered.json"), "utf-8")) as string[];
    const { brotliDecompressSync } = require("node:zlib") as typeof import("node:zlib");
    const load = (v: string) =>
      JSON.parse(
        brotliDecompressSync(
          readFileSync(join(STORE, "dumps", "ntoskrnl.exe", "x64", `${v}.json.br`)),
        ).toString("utf-8"),
      );

    // a short range, so the full walk is cheap
    const range = covered.slice(-4);
    const full = timeline(
      range.map((label) => ({
        label,
        tree: new DumpAdapter(load(label)).typeByName("_EPROCESS"),
        present: true,
      })),
    );
    const states = statesInRange(index, range[0]!, range[range.length - 1]!);
    const indexed = fieldHistoriesFromStates(
      states,
      full.fieldHistories.map((h) => h.path),
    );

    // every build the full walk reports must resolve to the same offset
    // through the index (which stores only change points)
    for (const h of full.fieldHistories) {
      for (const point of h.points) {
        const at = stateAt(index, point.build);
        expect(at, `state for ${point.build}`).not.toBeNull();
        expect(at!.fields[h.path] ?? null, `${h.path} @ ${point.build}`).toBe(point.offset);
      }
    }
  });
});
