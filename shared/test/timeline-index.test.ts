import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions } from "../src/version.js";
import {
  appendState,
  extendPresence,
  presenceInRange,
  fieldHistoriesFromStates,
  generateIndexPseudocode,
  transitionsFromStates,
  resolveNestedPath,
  type TimelineState,
  layoutSignature,
  selectFields,
  stateAt,
  statesInRange,
  type TimelineIndex,
} from "../src/timeline-index.js";
import { DumpAdapter } from "../src/diff/DumpAdapter.js";
import { ChangeKind } from "../src/diff/TypeDiffer.js";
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

describe("transitions from states (the diff table)", () => {
  // annotated: the two states have different keys, and TS would otherwise
  // infer a union whose optional members do not satisfy Record<string, number>
  const states: TimelineState[] = [
    { from: "10.0.26100.1", sizeof: 16, fields: { A: 0, Gone: 8, Shifts: 4 } },
    { from: "10.0.26100.9", sizeof: 24, fields: { A: 0, Shifts: 12, New: 16 } },
  ];

  it("reports moved, added and removed between consecutive states", () => {
    const [t] = transitionsFromStates(states);
    expect(t!.from).toBe("10.0.26100.1");
    expect(t!.to).toBe("10.0.26100.9");
    const byPath = new Map(t!.changes.map((c) => [c.path, c]));
    expect(byPath.get("Gone")).toMatchObject({ kind: "REMOVED", fromOffset: 8 });
    expect(byPath.get("Shifts")).toMatchObject({ kind: "MOVED", fromOffset: 4, toOffset: 12, offsetDelta: 8 });
    expect(byPath.get("New")).toMatchObject({ kind: "ADDED", toOffset: 16 });
    // A did not change: absent from the table
    expect(byPath.has("A")).toBe(false);
  });

  it("reports a real move with its delta", () => {
    const [t] = transitionsFromStates([
      { from: "a", sizeof: 8, fields: { X: 4 } },
      { from: "b", sizeof: 8, fields: { X: 12 } },
    ]);
    expect(t!.changes[0]).toMatchObject({ path: "X", kind: "MOVED", offsetDelta: 8 });
  });

  it("emits nothing when two states are identical", () => {
    expect(
      transitionsFromStates([
        { from: "a", sizeof: 8, fields: { X: 4 } },
        { from: "b", sizeof: 8, fields: { X: 4 } },
      ]),
    ).toEqual([]);
  });

  it("matches the diff view's table for the real corpus", () => {
    const index = JSON.parse(readFileSync(join(TL, "_EPROCESS.json"), "utf-8")) as TimelineIndex;
    const states = statesInRange(
      index,
      "10.0.26100.863",
      "10.0.28000.3614",
    );
    const transitions = transitionsFromStates(states);
    expect(transitions.length).toBeGreaterThan(0);
    for (const t of transitions) {
      expect(t.changes.length).toBeGreaterThan(0);
      for (const c of t.changes) {
        expect(["ADDED", "REMOVED", "MOVED", "TYPE_CHANGED"]).toContain(c.kind);
      }
    }
  });
});

describe("nested field paths", () => {
  const root: TimelineIndex = {
    type: "_EPROCESS", binary: "b", arch: "x64",
    states: [
      { from: "10.0.26100.1", sizeof: 16, fields: { Pcb: 0, Other: 8 }, types: { Pcb: "_KPROCESS" } },
      { from: "10.0.26100.9", sizeof: 16, fields: { Pcb: 4, Other: 8 }, types: { Pcb: "_KPROCESS" } },
      { from: "10.0.28000.1", sizeof: 16, fields: { Pcb: 4, Other: 8 }, types: { Pcb: "_KPROCESS" } },
    ],
  };
  // the nested type has FEWER change points than the root: 3 root states,
  // 2 nested states, so the lookup must be by build and not by position
  const inner: TimelineIndex = {
    type: "_KPROCESS", binary: "b", arch: "x64",
    states: [
      { from: "10.0.26100.1", sizeof: 8, fields: { DirectoryTableBase: 0x28 } },
      { from: "10.0.28000.1", sizeof: 8, fields: { DirectoryTableBase: 0x30 } },
    ],
  };
  const indexes = new Map([
    ["_EPROCESS", root],
    ["_KPROCESS", inner],
  ]);

  it("accumulates offsets through a nested type, by build", () => {
    // 0x0+0x28, 0x4+0x28 (nested inherits), 0x4+0x30 (nested changed)
    expect(resolveNestedPath(indexes, "_EPROCESS", ["Pcb", "DirectoryTableBase"])).toEqual([
      0x28, 0x2c, 0x34,
    ]);
  });

  it("returns null per state when a segment is missing", () => {
    expect(resolveNestedPath(indexes, "_EPROCESS", ["Pcb", "Nope"])).toEqual([null, null, null]);
  });

  it("returns null when the member is not a named aggregate", () => {
    expect(resolveNestedPath(indexes, "_EPROCESS", ["Other", "X"])).toEqual([null, null, null]);
  });

  it("returns null for an unknown root", () => {
    expect(resolveNestedPath(indexes, "_NOPE", ["A"])).toBeNull();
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
    const covered = JSON.parse(readFileSync(join(TL, "covered.json"), "utf-8")) as string[];
    expect(index.type).toBe("_EPROCESS");
    expect(index.states.length).toBeGreaterThan(1);
    // the index compresses builds into layouts; a state per build would mean
    // it stored every dump instead of its change points
    expect(index.states.length * 10).toBeLessThan(covered.length);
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

describe("nested paths through anonymous aggregates", () => {
  // an anonymous union has no published type, so the builder indexes it under
  // a synthetic path-qualified name and points the parent's types map at it
  const anon: TimelineIndex = {
    type: "__anon___ACCESS_STATE_Privileges",
    binary: "ntoskrnl.exe",
    arch: "x64",
    states: [{ from: "10.0.10240.16384", sizeof: 44, fields: { InitialPrivilegeSet: 0, PrivilegeSet: 0 }, types: { InitialPrivilegeSet: "_INITIAL_PRIVILEGE_SET" } }],
  };
  const priv: TimelineIndex = {
    type: "_INITIAL_PRIVILEGE_SET",
    binary: "ntoskrnl.exe",
    arch: "x64",
    states: [{ from: "10.0.10240.16384", sizeof: 12, fields: { PrivilegeCount: 0, Control: 4, Privilege: 8 } }],
  };
  const root: TimelineIndex = {
    type: "_ACCESS_STATE",
    binary: "ntoskrnl.exe",
    arch: "x64",
    states: [
      { from: "10.0.10240.16384", sizeof: 160, fields: { Privileges: 80 }, types: { Privileges: "__anon___ACCESS_STATE_Privileges" } },
      { from: "10.0.22000.194", sizeof: 160, fields: { Privileges: 88 }, types: { Privileges: "__anon___ACCESS_STATE_Privileges" } },
    ],
  };
  const indexes = new Map<string, TimelineIndex>([
    ["_ACCESS_STATE", root],
    ["__anon___ACCESS_STATE_Privileges", anon],
    ["_INITIAL_PRIVILEGE_SET", priv],
  ]);

  it("walks three segments to an absolute offset", () => {
    expect(resolveNestedPath(indexes, "_ACCESS_STATE", ["Privileges", "InitialPrivilegeSet", "PrivilegeCount"]))
      .toEqual([80, 88]);
  });

  it("accumulates the anonymous member's own offset, not just the root's", () => {
    const moved: TimelineIndex = {
      ...anon,
      states: [{ ...anon.states[0]!, fields: { InitialPrivilegeSet: 4, PrivilegeSet: 4 }, types: anon.states[0]!.types }],
    };
    const withMoved = new Map(indexes);
    withMoved.set("__anon___ACCESS_STATE_Privileges", moved);
    expect(resolveNestedPath(withMoved, "_ACCESS_STATE", ["Privileges", "InitialPrivilegeSet", "PrivilegeCount"]))
      .toEqual([84, 92]);
  });
});

describe("transitionsFromStates: TYPE_CHANGED", () => {
  const st = (
    from: string,
    fields: Record<string, number>,
    types?: Record<string, string>,
  ) => ({ from, sizeof: 8, fields, ...(types ? { types } : {}) });

  it("reports a named-aggregate type change at an unchanged offset", () => {
    // _MI_SYSTEM_IMAGE_STATE.LoadLock: _KMUTANT -> _EX_PUSH_LOCK at 0x10
    const t = transitionsFromStates([
      st("10.0.17763.9479", { LoadLock: 16 }, { LoadLock: "_KMUTANT" }),
      st("10.0.18362.30", { LoadLock: 16 }, { LoadLock: "_EX_PUSH_LOCK" }),
    ]);
    expect(t).toHaveLength(1);
    const c = t[0]!.changes.find((x) => x.path === "LoadLock")!;
    expect(c.kind).toBe(ChangeKind.TYPE_CHANGED);
    expect(c.fromType).toBe("_KMUTANT");
    expect(c.toType).toBe("_EX_PUSH_LOCK");
    expect(c.fromOffset).toBe(16);
    expect(c.toOffset).toBe(16);
  });

  it("reports a change from an aggregate to a base slot", () => {
    const t = transitionsFromStates([
      st("10.0.10240.16384", { X: 8 }, { X: "_LIST_ENTRY" }),
      st("10.0.10586.0", { X: 8 }),
    ]);
    const c = t[0]!.changes.find((x) => x.path === "X")!;
    expect(c.kind).toBe(ChangeKind.TYPE_CHANGED);
    expect(c.fromType).toBe("_LIST_ENTRY");
    expect(c.toType).toBeUndefined();
  });

  it("stays quiet when both sides are base-typed (no types entry)", () => {
    // bitfield siblings share an offset and are absent from the types map:
    // an offset-only read must not invent a change for them
    const t = transitionsFromStates([
      st("10.0.14393.6795", { BpbState: 2 }),
      st("10.0.14393.6897", { BpbState: 2 }),
    ]);
    expect(t).toHaveLength(0);
  });

  it("bitfield placement change emits BITFIELD_CHANGED when both states measured", () => {
    const t = transitionsFromStates([
      { from: "10.0.16299.15", sizeof: 4, fields: { Flags: 0 }, bitfields: { Flags: { position: 5, width: 3 } } },
      { from: "10.0.16299.334", sizeof: 4, fields: { Flags: 0 }, bitfields: { Flags: { position: 0, width: 3 } } },
    ]);
    expect(t).toHaveLength(1);
    const c = t[0]!.changes[0]!;
    expect(c.kind).toBe(ChangeKind.BITFIELD_CHANGED);
    expect(c.fromType).toBe("bits 5-7");
    expect(c.toType).toBe("bits 0-2");
  });

  it("an unmeasured state never claims a bitfield change against a measured one", () => {
    // pre-position states carry no bitfields map: the placement compare is
    // skipped entirely rather than reading 'not a bitfield -> bits 0-2'
    const t = transitionsFromStates([
      { from: "10.0.16299.15", sizeof: 4, fields: { Flags: 0 } },
      { from: "10.0.16299.334", sizeof: 4, fields: { Flags: 0 }, bitfields: { Flags: { position: 0, width: 3 } } },
    ]);
    expect(t).toHaveLength(0);
  });

  it("layoutSignature covers bitfield placement", () => {
    const base = { from: "10.0.1.1", sizeof: 4, fields: { Flags: 0 } };
    const a: TimelineState = { ...base, bitfields: { Flags: { position: 0, width: 3 } } };
    const b: TimelineState = { ...base, bitfields: { Flags: { position: 5, width: 3 } } };
    // same fields map, different placement: the signatures must differ or
    // appendState would fold a real placement change into the old state
    expect(layoutSignature(a)).not.toBe(layoutSignature(b));
  });

  it("still reports a move and a type change on the same member", () => {
    const t = transitionsFromStates([
      st("10.0.10240.16384", { X: 8 }, { X: "_KMUTANT" }),
      st("10.0.10586.0", { X: 16 }, { X: "_EX_PUSH_LOCK" }),
    ]);
    const kinds = t[0]!.changes.map((c) => c.kind);
    expect(kinds).toContain(ChangeKind.MOVED);
    expect(kinds).toContain(ChangeKind.TYPE_CHANGED);
  });
});

describe("presence: absence is first-class", () => {
  it("extends a presence interval only across contiguous corpus builds", () => {
    const p: Array<{ from: string; to: string }> = [];
    extendPresence(p, "10.0.1.1", null);
    extendPresence(p, "10.0.1.2", "10.0.1.1");
    // the predecessor is the corpus build before this one, not the last present one
    extendPresence(p, "10.0.10.1", "10.0.5.1");
    extendPresence(p, "10.0.10.2", "10.0.10.1");
    expect(p).toEqual([
      { from: "10.0.1.1", to: "10.0.1.2" },
      { from: "10.0.10.1", to: "10.0.10.2" },
    ]);
  });

  it("absorbs a build wedged between already-covered builds (MSU recovery)", () => {
    // mirrors the _EPROCESS corruption: the interval already spans past the
    // wedged build, whose corpus predecessor sits inside that same interval
    const p: Array<{ from: string; to: string }> = [];
    extendPresence(p, "10.0.1.1", null);
    extendPresence(p, "10.0.10.1", "10.0.1.1");
    extendPresence(p, "10.0.5.1", "10.0.2.1");
    expect(p).toEqual([{ from: "10.0.1.1", to: "10.0.10.1" }]);
  });

  it("absorbs a wedged build by covering-search when the tail interval is newer", () => {
    const p: Array<{ from: string; to: string }> = [];
    extendPresence(p, "10.0.1.1", null);
    extendPresence(p, "10.0.1.2", "10.0.1.1");
    extendPresence(p, "10.0.20.1", "10.0.5.9");
    extendPresence(p, "10.0.5.1", "10.0.1.2");
    expect(p).toEqual([
      { from: "10.0.1.1", to: "10.0.5.1" },
      { from: "10.0.20.1", to: "10.0.20.1" },
    ]);
  });

  it("ignores a build already inside an interval", () => {
    const p: Array<{ from: string; to: string }> = [
      { from: "10.0.1.1", to: "10.0.10.1" },
    ];
    extendPresence(p, "10.0.5.1", "10.0.5.0");
    expect(p).toEqual([{ from: "10.0.1.1", to: "10.0.10.1" }]);
  });

  it("keeps new single-build intervals sorted", () => {
    const p: Array<{ from: string; to: string }> = [];
    extendPresence(p, "10.0.9.1", null);
    extendPresence(p, "10.0.2.1", null);
    expect(p).toEqual([
      { from: "10.0.2.1", to: "10.0.2.1" },
      { from: "10.0.9.1", to: "10.0.9.1" },
    ]);
  });

  it("clips presence to the requested range", () => {
    expect(
      presenceInRange(
        [
          { from: "10.0.1.1", to: "10.0.1.5" },
          { from: "10.0.9.1", to: "10.0.9.9" },
        ],
        "10.0.1.3",
        "10.0.10.0",
      ),
    ).toEqual([
      { from: "10.0.1.3", to: "10.0.1.5" },
      { from: "10.0.9.1", to: "10.0.9.9" },
    ]);
    expect(presenceInRange([{ from: "10.0.1.1", to: "10.0.1.5" }], "10.0.2.0", "10.0.3.0")).toEqual([]);
  });

  it("emits an absence window between presence intervals (F1)", () => {
    const states = [
      { from: "10.0.19041.1", sizeof: 16, fields: { A: 0 } },
      { from: "10.0.19041.1000", sizeof: 16, fields: { A: 8 } },
    ];
    const out = generateIndexPseudocode(
      "_T",
      states,
      ["A"],
      { from: "10.0.19041.1", to: "10.0.19041.1000", builds: 3 },
      [
        { from: "10.0.19041.1", to: "10.0.19041.1" },
        { from: "10.0.19041.1000", to: "10.0.19041.1000" },
      ],
    );
    expect(out).toContain("#define WINVER_AFTER(b, u)");
    expect(out).toContain(
      "if (WINVER_AFTER(19041, 1) && !WINVER_AT_LEAST(19041, 1000)) return SIZE_MAX; // absent",
    );
    expect(out).toContain("if (WINVER_AT_LEAST(19041, 1000)) return 0x8;");
  });

  it("emits a head window for a constant field that appears late", () => {
    const states = [{ from: "10.0.19041.500", sizeof: 16, fields: { L: 4 } }];
    const out = generateIndexPseudocode(
      "_T",
      states,
      ["L"],
      { from: "10.0.19041.1", to: "10.0.19041.500", builds: 2 },
      [{ from: "10.0.19041.500", to: "10.0.19041.500" }],
    );
    expect(out).toContain("if (!WINVER_AT_LEAST(19041, 500)) return SIZE_MAX; // absent");
    expect(out).toContain("return 0x4; // constant across this range");
  });

  it("emits a tail window when the type disappears before the range ends", () => {
    const states = [{ from: "10.0.19041.1", sizeof: 16, fields: { A: 4 } }];
    const out = generateIndexPseudocode(
      "_T",
      states,
      ["A"],
      { from: "10.0.19041.1", to: "10.0.19041.9000", builds: 3 },
      [{ from: "10.0.19041.1", to: "10.0.19041.1000" }],
    );
    expect(out).toContain("if (WINVER_AFTER(19041, 1000)) return SIZE_MAX; // absent");
  });

  it("keeps the legacy output shape when presence is not supplied", () => {
    const states = [{ from: "10.0.26100.1", sizeof: 16, fields: { A: 4 } }];
    const out = generateIndexPseudocode("_T", states, ["A"], {
      from: "10.0.26100.1",
      to: "10.0.26100.1",
    });
    expect(out).not.toContain("WINVER_AFTER");
    expect(out).toContain("constant across this range");
  });
});
