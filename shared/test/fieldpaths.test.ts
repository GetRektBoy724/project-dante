import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diffSymbols } from "../src/diff/SymbolDiffer.js";
import { resolveFieldPath, diffFieldPaths, type FieldDump } from "../src/fieldpaths.js";

const STORE = join(import.meta.dirname, "..", "..", "data", "store", "dumps", "ntoskrnl.exe", "x64");

function loadBuild(version: string): FieldDump {
  const { brotliDecompressSync } = require("node:zlib") as typeof import("node:zlib");
  return JSON.parse(
    brotliDecompressSync(readFileSync(join(STORE, `${version}.json.br`))).toString("utf-8"),
  ) as FieldDump;
}

describe("SymbolDiffer: RVA movement and whitelists", () => {
  const from = [
    { name: "KiServiceTable", rva: 0x1000, section: 8 },
    { name: "KiSystemCall64", rva: 0x2000, section: 8 },
    { name: "PspNotifyEnableMask", rva: 0x3000, section: 25 },
    { name: "Gone", rva: 0x4000, section: 25 },
  ];
  const to = [
    { name: "KiServiceTable", rva: 0x1040, section: 8 },
    { name: "KiSystemCall64", rva: 0x2000, section: 8 },
    { name: "PspNotifyEnableMask", rva: 0x30a0, section: 25 },
    { name: "New", rva: 0x5000, section: 25 },
  ];

  it("defaults to presence only — a moved symbol is not a change", () => {
    const changes = diffSymbols(from, to);
    expect(changes).toEqual([
      { name: "Gone", kind: "REMOVED" },
      { name: "New", kind: "ADDED", rva: 0x5000 },
    ]);
  });

  it("includeRva reports movement with the delta", () => {
    const moved = diffSymbols(from, to, { includeRva: true }).filter((c) => c.kind === "MOVED");
    expect(moved).toEqual([
      {
        name: "KiServiceTable", kind: "MOVED",
        rva: 0x1040, fromRva: 0x1000, toRva: 0x1040, rvaDelta: 0x40,
      },
      {
        name: "PspNotifyEnableMask", kind: "MOVED",
        rva: 0x30a0, fromRva: 0x3000, toRva: 0x30a0, rvaDelta: 0xa0,
      },
    ]);
  });

  it("whitelist reports every requested symbol, including unchanged and absent", () => {
    // MOVED is opt-in: a whitelist alone reports presence, the flag adds
    // movement (docs/usage.md, /diff)
    const changes = diffSymbols(from, to, {
      only: ["KiServiceTable", "KiSystemCall64", "PspNotifyEnableMask", "Nope"],
      includeRva: true,
    });
    expect(changes).toEqual([
      { name: "KiServiceTable", kind: "MOVED", rva: 0x1040, fromRva: 0x1000, toRva: 0x1040, rvaDelta: 0x40 },
      { name: "KiSystemCall64", kind: "UNCHANGED", rva: 0x2000, fromRva: 0x2000, toRva: 0x2000, rvaDelta: 0 },
      { name: "Nope", kind: "NOT_FOUND" },
      { name: "PspNotifyEnableMask", kind: "MOVED", rva: 0x30a0, fromRva: 0x3000, toRva: 0x30a0, rvaDelta: 0xa0 },
    ]);
  });

  it("whitelist excludes everything else", () => {
    const changes = diffSymbols(from, to, { only: ["KiSystemCall64"] });
    expect(changes.map((c) => c.name)).toEqual(["KiSystemCall64"]);
  });
});

describe("field paths: nested absolute offsets on the real corpus", () => {
  const dump = loadBuild("10.0.28000.3614");

  it("resolves a direct member", () => {
    const { resolved } = resolveFieldPath(dump, "_EPROCESS.UniqueProcessId");
    expect(resolved).toBeDefined();
    expect(resolved!.absoluteOffset).toBe(0x1d0);
    expect(resolved!.typeName).toBe("VOID*");
  });

  it("accumulates offsets through a nested type", () => {
    const { resolved } = resolveFieldPath(dump, "_EPROCESS.Pcb.DirectoryTableBase");
    expect(resolved).toBeDefined();
    // Pcb sits at 0x0, DirectoryTableBase at 0x28 inside _KPROCESS
    expect(resolved!.absoluteOffset).toBe(0x28);
    expect(resolved!.typeName).toBe("ULONGLONG");
  });

  it("resolves a bitfield member with its width", () => {
    const { resolved } = resolveFieldPath(dump, "_EPROCESS.JobNotReallyActive");
    expect(resolved).toBeDefined();
    expect(resolved!.bitfieldWidth).toBe(1);
  });

  it("reports a bad path instead of throwing", () => {
    expect(resolveFieldPath(dump, "_EPROCESS.NoSuchField").error).toContain("no field");
    expect(resolveFieldPath(dump, "_NOT_A_TYPE.X").error).toContain("not in this build");
    expect(resolveFieldPath(dump, "garbage").error).toContain("spec must be");
  });

  it("diffs field paths across two real builds", () => {
    const older = loadBuild("10.0.28000.3501");
    const changes = diffFieldPaths(older, dump, [
      "_EPROCESS.UniqueProcessId",
      "_EPROCESS.Pcb.DirectoryTableBase",
    ]);
    expect(changes.map((c) => c.kind)).toEqual(["UNCHANGED", "UNCHANGED"]);
    for (const c of changes) {
      expect(c.fromOffset).toBe(c.toOffset);
      expect(c.offsetDelta).toBe(0);
    }
  });

  it("reports an unresolved spec rather than a false unchanged", () => {
    const older = loadBuild("10.0.28000.3501");
    const [change] = diffFieldPaths(older, dump, ["_EPROCESS.DefinitelyNotAField"]);
    expect(change!.kind).toBe("UNRESOLVED");
  });
});
