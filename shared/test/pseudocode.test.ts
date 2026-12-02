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

const OLD = "10.0.28000.3501";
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
    expect(out).toContain(`if (build == ${NEW}) {`);
    expect(out).toContain("flink = *(typeof(Flink)*)(base + 0x18);");
    expect(out).toContain(`} else if (build == ${OLD}) {`);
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
    expect(out).toContain("uintptr_t KiServiceTable_rva(uint32_t build) {");
    expect(out).toContain(`if (build == ${NEW}) return 0x`);
    expect(out).toContain(`if (build == ${OLD}) return 0x`);
    expect(out).toContain("return 0;");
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
    expect(out).toContain("return 0;");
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
    expect(out).toContain("uintptr_t KiServiceTable_rva(uint32_t build)");
    expect(out).toContain("uintptr_t PspNotifyEnableMask_rva(uint32_t build)");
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
    expect(out).toContain(`if (build == ${NEW}) return 0x18;`);
    expect(out).toContain(`if (build == ${OLD}) return 0x10;`);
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
