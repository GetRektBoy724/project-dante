import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { join } from "node:path";
import { DumpAdapter } from "../src/diff/DumpAdapter.js";
import { diff, ChangeKind } from "../src/diff/TypeDiffer.js";
import { timeline, type BuildEntry } from "../src/diff/TimelineDiffer.js";
import { generateDiffPseudocode } from "../src/diff/DiffPseudocode.js";
import { generateTimelinePseudocode } from "../src/diff/TimelinePseudocode.js";
import { generateSymbolPseudocode } from "../src/diff/ConstantPseudocode.js";
import { generateFieldPathPseudocode } from "../src/diff/ConstantPseudocode.js";
import { diffFieldPaths } from "../src/fieldpaths.js";
import { diffSymbols } from "../src/diff/SymbolDiffer.js";

const STORE = join(import.meta.dirname, "..", "..", "data", "store", "dumps", "ntoskrnl.exe", "x64");

function load(version: string): any {
  return JSON.parse(
    brotliDecompressSync(readFileSync(join(STORE, `${version}.json.br`))).toString("utf-8"),
  );
}

// distinct build numbers, so a build-number dispatch is expressible
const OLD = "10.0.26100.9974";
const NEW = "10.0.28000.3614";

describe("type diff pseudocode", () => {
  it("records both builds and their sizes", () => {
    const a = load(OLD);
    const b = load(NEW);
    const name = "_EPROCESS";
    const ta = new DumpAdapter(a).typeByName(name)!;
    const tb = new DumpAdapter(b).typeByName(name)!;
    const changes = diff(ta, tb);
    const out = generateDiffPseudocode(
      { fromBuild: OLD, toBuild: NEW, typeName: name, fromSize: ta.sizeof, toSize: tb.sizeof },
      changes,
    );
    expect(out).toContain(`// ${name}: layout comparison`);
    expect(out).toContain(`//   from: ${OLD}`);
    expect(out).toContain(`//   to:   ${NEW}`);
    expect(out).toContain("sizeof 0x840");
  });

  it("emits a build dispatch for moved fields", () => {
    // a type that moves between these builds, if one exists; otherwise the
    // synthetic change list exercises the shape
    const changes = [
      {
        path: "Flink",
        kind: ChangeKind.MOVED,
        fromOffset: 0x10,
        toOffset: 0x18,
        offsetDelta: 8,
      },
    ];
    const out = generateDiffPseudocode(
      { fromBuild: OLD, toBuild: NEW, typeName: "_LIST_ENTRY" },
      changes,
    );
    // equality, not a range: a diff knows these two builds and nothing about
    // the builds between or after them
    expect(out).toContain("if (WINVER_IS(28000, 3614)) {");
    expect(out).toContain("flink = *(typeof(Flink)*)(base + 0x18);");
    expect(out).toContain("} else if (WINVER_IS(26100, 9974)) {");
    expect(out).not.toContain("WINVER_AT_LEAST");
    expect(out).toContain("flink = *(typeof(Flink)*)(base + 0x10);");
  });

  it("explains an insertion when every later field shifted uniformly", () => {
    const changes = [
      { path: "NewField", kind: ChangeKind.ADDED, toOffset: 0x20, toType: "ULONG" },
      { path: "A", kind: ChangeKind.MOVED, fromOffset: 0x20, toOffset: 0x24, offsetDelta: 4 },
      { path: "B", kind: ChangeKind.MOVED, fromOffset: 0x24, toOffset: 0x28, offsetDelta: 4 },
    ];
    const out = generateDiffPseudocode({ fromBuild: OLD, toBuild: NEW, typeName: "T" }, changes);
    expect(out).toContain("A new field (ULONG ) was inserted at 0x20");
    expect(out).toContain("shifted uniformly by +4 bytes");
  });

  it("says so when nothing changed", () => {
    const out = generateDiffPseudocode({ fromBuild: OLD, toBuild: NEW, typeName: "T" }, []);
    expect(out).toContain("// No differences between builds.");
  });
});

describe("timeline pseudocode on the real corpus", () => {
  const versions = ["10.0.28000.3501", "10.0.28000.3614"];
  const entries: BuildEntry[] = versions.map((v) => {
    const dump = load(v);
    return { label: v, tree: new DumpAdapter(dump).typeByName("_EPROCESS"), present: true };
  });
  const tl = timeline(entries);
  const out = generateTimelinePseudocode("_EPROCESS", versions, tl);

  it("opens with the range it covers", () => {
    expect(out).toContain("// _EPROCESS evolution across 2 builds");
    expect(out).toContain(`//   ${versions[0]} -> ${versions[1]}`);
  });

  it("lists stable fields with their offsets, capped", () => {
    expect(out).toContain("// Stable across all builds (");
    expect(out).toMatch(/\/\/   \w+ @0x[0-9a-f]+/);
    // a 265-field struct must not dump every field
    expect(out).toContain("//   … and ");
  });

  it("does not claim the first build 'added' fields it already had", () => {
    // fields present in the range's first build are seeded with addedIn =
    // first build; labelling those "added in" is misleading
    const stable = out.split("// Stable across all builds")[1] ?? "";
    expect(stable).not.toContain(`added in ${versions[0]}`);
  });

  it("is deterministic and non-empty", () => {
    const again = generateTimelinePseudocode("_EPROCESS", versions, tl);
    expect(again).toBe(out);
    expect(out.length).toBeGreaterThan(200);
  });
});

describe("timeline dispatch: adjacent equal offsets collapse into ranges", () => {
  // mirrors the reported shape: builds sharing an offset become one `>`
  // condition, a lone build stays `==`, and the oldest run is `>=`
  const labels = [
    "10.0.10240.16384",
    "10.0.10586.0",
    "10.0.14393.0",
    "10.0.17763.1",
    "10.0.18363.1",
    "10.0.22631.1",
    "10.0.26100.1",
  ];
  const offsets = [0x2f0, 0x2f0, 0x620, 0x2f0, 0x2f0, 0x1d8, 0x1d8];
  const tl = {
    transitions: [],
    fieldHistories: [
      {
        path: "ActiveProcessLinks",
        points: labels.map((build, i) => ({ build, offset: offsets[i]! })),
        addedIn: null,
        removedIn: null,
        typeChanges: [],
      },
    ],
  };
  const out = generateTimelinePseudocode("_EPROCESS", labels, tl as never);

  it("uses full versions, never version strings as literals", () => {
    expect(out).not.toContain("build == 10.");
    expect(out).toContain("uint32_t buildNumber, uint32_t ubr");
    expect(out).toContain("#define WINVER_AT_LEAST(b, u)");
  });

  it("emits one branch per run, newest first", () => {
    const branches = out.split("\n").filter((l) => /WINVER_AT_LEAST\(\d/.test(l));
    expect(branches).toEqual([
      "    if (WINVER_AT_LEAST(22631, 1)) return 0x1d8;",
      "    else if (WINVER_AT_LEAST(17763, 1)) return 0x2f0;",
      "    else if (WINVER_AT_LEAST(14393, 0)) return 0x620;",
      "    else if (WINVER_AT_LEAST(10240, 16384)) return 0x2f0;",
    ]);
  });

  it("keeps an out-of-range fallback", () => {
    expect(out).toContain("else return SIZE_MAX; // outside this range");
  });
});

describe("symbol pseudocode", () => {
  it("emits one constant per build for a moved symbol", () => {
    const a = load(OLD);
    const b = load(NEW);
    const changes = diffSymbols(a.symbols, b.symbols, {
      only: ["KiServiceTable"],
      includeRva: true,
    });
    const out = generateSymbolPseudocode(OLD, NEW, changes);
    expect(out).toContain("// KiServiceTable: RVA across builds");
    expect(out).toContain(`//   ${OLD}: 0x`);
    expect(out).toContain(`//   ${NEW}: 0x`);
    expect(out).toContain("// moved ");
    expect(out).toContain("uintptr_t KiServiceTable_rva(uint32_t buildNumber, uint32_t ubr) {");
    // the UBR distinguishes two builds of the same line
    expect(out).toContain("if (WINVER_IS(28000, 3614)) return 0x");
    expect(out).toContain("if (WINVER_IS(26100, 9974)) return 0x");
    // RVA 0 is real for some symbols, so absence is -1, never 0
    expect(out).toContain("return ((uintptr_t)-1);");
  });

  it("records 'unchanged' explicitly", () => {
    const changes = [
      { name: "Stable", kind: "UNCHANGED" as const, fromRva: 0x100, toRva: 0x100, rvaDelta: 0 },
    ];
    const out = generateSymbolPseudocode(OLD, NEW, changes);
    expect(out).toContain("// unchanged: 0x100 in both builds");
  });

  it("calls out a name that exists in neither build", () => {
    const changes = [{ name: "Nope", kind: "NOT_FOUND" as const }];
    const out = generateSymbolPseudocode(OLD, NEW, changes);
    expect(out).toContain("// not found in either build (check the spelling)");
    expect(out).toContain("return ((uintptr_t)-1);");
  });

  it("handles several symbols with per-symbol functions", () => {
    const a = load(OLD);
    const b = load(NEW);
    const changes = diffSymbols(a.symbols, b.symbols, {
      only: ["KiServiceTable", "PspNotifyEnableMask"],
      includeRva: true,
    });
    const out = generateSymbolPseudocode(OLD, NEW, changes);
    expect(out).toContain("2 symbols: RVA across builds");
    expect(out).toContain("uintptr_t KiServiceTable_rva(uint32_t buildNumber, uint32_t ubr)");
    expect(out).toContain("uintptr_t PspNotifyEnableMask_rva(uint32_t buildNumber, uint32_t ubr)");
  });
});

describe("field path pseudocode", () => {
  it("emits the absolute offset per build", () => {
    const a = load(OLD);
    const b = load(NEW);
    const changes = diffFieldPaths(a, b, ["_EPROCESS.Pcb.DirectoryTableBase"]);
    const out = generateFieldPathPseudocode(OLD, NEW, changes);
    expect(out).toContain("// _EPROCESS.Pcb.DirectoryTableBase: offset across builds");
    expect(out).toContain("// unchanged: 0x28 in both builds");
    expect(out).toContain("// type: ULONGLONG");
    // one distinct value across both builds -> a constant, not a lookup
    expect(out).toContain("#define EPROCESS_PCB_DIRECTORYTABLEBASE_OFFSET 0x28");
    expect(out).not.toContain("SIZE_MAX");
  });

  it("reports a moved offset with its delta", () => {
    const changes = [
      {
        spec: "_EPROCESS.Field",
        kind: "MOVED" as const,
        type: "_EPROCESS",
        fieldPath: "Field",
        fromOffset: 0x10,
        toOffset: 0x18,
        offsetDelta: 8,
        toType: "ULONG",
      },
    ];
    const out = generateFieldPathPseudocode(OLD, NEW, changes);
    expect(out).toContain("// moved +8 (0x10 -> 0x18)");
    expect(out).toContain("if (WINVER_IS(28000, 3614)) return 0x18;");
    expect(out).toContain("if (WINVER_IS(26100, 9974)) return 0x10;");
  });

  it("carries the reason for an unresolved path", () => {
    const a = load(OLD);
    const b = load(NEW);
    const changes = diffFieldPaths(a, b, ["_EPROCESS.NoSuchField"]);
    const out = generateFieldPathPseudocode(OLD, NEW, changes);
    expect(out).toContain("no field NoSuchField in _EPROCESS");
    expect(out).toContain("return SIZE_MAX;");
  });

  it("handles several paths", () => {
    const a = load(OLD);
    const b = load(NEW);
    const changes = diffFieldPaths(a, b, [
      "_EPROCESS.UniqueProcessId",
      "_EPROCESS.Pcb.DirectoryTableBase",
    ]);
    const out = generateFieldPathPseudocode(OLD, NEW, changes);
    expect(out).toContain("2 field paths: absolute offset across builds");
    // both are stable across this pair, so each collapses to a constant
    expect(out).toContain("#define EPROCESS_UNIQUEPROCESSID_OFFSET 0x1d0");
    expect(out).toContain("#define EPROCESS_PCB_DIRECTORYTABLEBASE_OFFSET 0x28");
  });
});

describe("diff pseudocode: one preamble, equality guards", () => {
  const from = "10.0.28000.3501";
  const to = "10.0.28000.3614";
  const syms = [
    { name: "KiServiceTable", kind: "MOVED", fromRva: 0xc7cb0, toRva: 0xe2640, rvaDelta: 108944 },
    { name: "KiSystemCall64", kind: "MOVED", fromRva: 0x412400, toRva: 0x7542c0, rvaDelta: 3415744 },
    { name: "PspNotifyEnableMask", kind: "MOVED", fromRva: 0xd2e6a0, toRva: 0xfd8aa8, rvaDelta: 2794504 },
  ] as Parameters<typeof generateSymbolPseudocode>[2];

  it("defines the helper once, not once per symbol", () => {
    const out = generateSymbolPseudocode(from, to, syms);
    expect(out.match(/#define WINVER_IS/g)).toHaveLength(1);
    expect(out.match(/WINVER_IS\(28000, 3614\)/g)).toHaveLength(syms.length);
  });

  it("defines the helper once, not once per field path", () => {
    const fields = [
      { spec: "_EPROCESS.UniqueProcessId", kind: "MOVED", fromOffset: 0x2e8, toOffset: 0x1d0, offsetDelta: -280 },
      { spec: "_EPROCESS.VadRoot", kind: "MOVED", fromOffset: 0x608, toOffset: 0x558, offsetDelta: -176 },
    ] as Parameters<typeof generateFieldPathPseudocode>[2];
    const out = generateFieldPathPseudocode(from, to, fields);
    expect(out.match(/#define WINVER_IS/g)).toHaveLength(1);
  });

  it("never uses the range guard: a diff knows two builds, not a range", () => {
    expect(generateSymbolPseudocode(from, to, syms)).not.toContain("WINVER_AT_LEAST");
  });

  it("omits the helper entirely when every value collapses to a #define", () => {
    const same = [
      { name: "A", kind: "UNCHANGED", fromRva: 0x10, toRva: 0x10, rvaDelta: 0 },
      { name: "B", kind: "UNCHANGED", fromRva: 0x20, toRva: 0x20, rvaDelta: 0 },
    ] as Parameters<typeof generateSymbolPseudocode>[2];
    const out = generateSymbolPseudocode(from, to, same);
    expect(out).not.toContain("#define WINVER_IS");
    expect(out).toContain("#define A_RVA 0x10");
  });
});

describe("diff pseudocode: presence-only symbols are not absent", () => {
  const from = "10.0.28000.3501";
  const to = "10.0.28000.3614";

  it("says movement was not compared instead of claiming the symbol is missing", () => {
    const changes = [
      { name: "KiServiceTable", kind: "UNCHANGED", rva: 0xe2640 },
    ] as Parameters<typeof generateSymbolPseudocode>[2];
    const out = generateSymbolPseudocode(from, to, changes);
    expect(out).not.toContain("not present in either build");
    expect(out).not.toContain("not found in either build");
    expect(out).toContain("RVA movement not compared (add rva=1)");
    expect(out).toContain("0xe2640");
  });

  it("still reports a genuinely absent symbol as absent", () => {
    const changes = [
      { name: "Typo", kind: "NOT_FOUND" },
    ] as Parameters<typeof generateSymbolPseudocode>[2];
    const out = generateSymbolPseudocode(from, to, changes);
    expect(out).toContain("not found in either build");
  });
});

describe("timeline absence: F1 regressions", () => {
  const B = ["10.0.19041.1", "10.0.19041.500", "10.0.19041.1000"];
  const leaf = (name: string, offset: number) => ({
    name,
    offset,
    type: { kind: "base", name: "ULONG" },
  });
  const struct = (fields: Array<[string, number]>) => ({
    kind: "struct",
    name: "T",
    sizeof: 16,
    fields: fields.map(([n, o]) => leaf(n, o)),
  });

  it("records movement across an absence gap instead of claiming stability", () => {
    const entries: BuildEntry[] = [
      { label: B[0]!, tree: struct([["A", 0]]) as never, present: true },
      { label: B[1]!, tree: null, present: false },
      { label: B[2]!, tree: struct([["A", 8]]) as never, present: true },
    ];
    const tl = timeline(entries);
    const a = tl.fieldHistories.find((h) => h.path === "A")!;
    expect(a.points.map((p) => p.offset)).toEqual([0, 8]);

    const out = generateTimelinePseudocode("T", B, tl);
    expect(out).not.toContain("Stable across all builds");
    expect(out).toContain(
      "if (WINVER_AFTER(19041, 1) && !WINVER_AT_LEAST(19041, 1000)) return SIZE_MAX; // absent",
    );
    expect(out).toContain("if (WINVER_AT_LEAST(19041, 1000)) return 0x8;");
    expect(out).toContain("else if (WINVER_AT_LEAST(19041, 1)) return 0x0;");
  });

  it("answers SIZE_MAX during a field's removal window, keeping both offsets", () => {
    const entries: BuildEntry[] = [
      { label: B[0]!, tree: struct([["L", 4]]) as never, present: true },
      { label: B[1]!, tree: struct([]) as never, present: true },
      { label: B[2]!, tree: struct([["L", 8]]) as never, present: true },
    ];
    const tl = timeline(entries);
    const l = tl.fieldHistories.find((h) => h.path === "L")!;
    expect(l.points.map((p) => p.offset)).toEqual([4, 8]);

    const out = generateTimelinePseudocode("T", B, tl);
    expect(out).toContain(
      "if (WINVER_AFTER(19041, 1) && !WINVER_AT_LEAST(19041, 1000)) return SIZE_MAX; // absent",
    );
    expect(out).toContain("if (WINVER_AT_LEAST(19041, 1000)) return 0x8;");
    expect(out).toContain("else if (WINVER_AT_LEAST(19041, 1)) return 0x4;");
  });

  it("does not list a gapped constant field as stable across all builds", () => {
    const entries: BuildEntry[] = [
      { label: B[0]!, tree: null, present: false },
      { label: B[1]!, tree: struct([["C", 4]]) as never, present: true },
      { label: B[2]!, tree: struct([["C", 4]]) as never, present: true },
    ];
    const tl = timeline(entries);
    const out = generateTimelinePseudocode("T", B, tl);
    expect(out).not.toContain("Stable across all builds");
    expect(out).toContain("if (!WINVER_AT_LEAST(19041, 500)) return SIZE_MAX; // absent");
    expect(out).toContain("if (WINVER_AT_LEAST(19041, 500)) return 0x4;");
  });
});
