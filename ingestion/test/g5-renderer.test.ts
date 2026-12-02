import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Record as PdbRecord, PdbEnvelope } from "@dante/shared";
import { renderType } from "../src/render/render.js";

/**
 * G5 — renderer goldens. Every flat-renderer fixture (FieldBuilder's
 * rendered C, exported one-way from Java) must reproduce byte-identically
 * from the corpus-envelope (the graph-complete record form) through the
 * TS renderer port.
 *
 * No case is exempt. The YAML-inference fixtures (issue27, union01,
 * union02, nest01) once carried a "structural essentials" escape hatch
 * because the union reconstruction was missing; porting FieldBuilder's
 * inference restored byte equality, and the escape hatch was deleted so it
 * can never hide a regression again.
 */

const FLAT = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "flat-renderer");
const ENVELOPE = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "corpus-envelope.json");

// The flat-renderer fixtures were exported with isVolatile order-sensitivity:
// fixture ULONG (id 7) is plain, but the corpus ALSO defines const/volatile
// ULONG variants at ids 24/25/26 used by mods01. The envelope is the truth.

function loadRecords(): Map<number, PdbRecord> {
  const env: PdbEnvelope = JSON.parse(readFileSync(ENVELOPE, "utf-8"));
  return new Map(env.records.map((r) => [r.typeIndex, r] as const));
}

describe("G5: renderer goldens (byte-identical)", () => {
  const records = loadRecords();

  for (const file of readdirSync(FLAT).sort()) {
    const caseName = file.replace(/\.json$/, "");
    const golden = JSON.parse(readFileSync(join(FLAT, file), "utf-8")) as {
      case: string;
      cSource: string;
    };

    it(`case ${caseName} renders byte-identically`, () => {
      // The fixture's case name is the TYPE name; find its type index in
      // the envelope (byName: last def wins)
      const byName = new Map<string, number>();
      for (const [ti, r] of records) {
        if (r.name && !r.forwardDecl) byName.set(r.name, ti);
      }
      const ti = byName.get(golden.case);
      expect(ti, `type ${golden.case} present in envelope`).toBeDefined();

      const rendered = renderType(records, ti!);

      expect(rendered).toBe(golden.cSource);
    });
  }
});

describe("G5: regenerated cases carry real structure (PDB ground truth)", () => {
  const records = loadRecords();
  const byName = new Map<string, number>();
  for (const [ti, r] of records) {
    if (r.name && !r.forwardDecl) byName.set(r.name, ti);
  }

  it("union01: members are union arms at offset 0 (no struct inference)", () => {
    const rendered = renderType(records, byName.get("union01")!);
    expect(rendered).toContain("union union01");
    expect(rendered).toContain("ULONG A;");
    expect(rendered).toContain("ULONGLONG B;");
    expect(rendered).toContain("VOID* C;");
    // No nested struct{} — the YAML golden had none either, but confirm
    // the renderer did not INVENT one
    expect(rendered).not.toContain("struct\n");
  });

  it("issue27: bitfields render with true widths from the record", () => {
    const rendered = renderType(records, byName.get("issue27")!);
    expect(rendered).toContain("ULONGLONG Blink:40;");
    expect(rendered).toContain("ULONGLONG ShareCount:62;");
    expect(rendered).toContain("LONGLONG EntireField;");
  });

  it("nest01: named members render as plain REF fields", () => {
    const rendered = renderType(records, byName.get("nest01")!);
    expect(rendered).toContain("struct LIST_ENTRY Link;");
    expect(rendered).toContain("ULONG Value;");
  });

  it("union02: true union arms (no inferred struct run)", () => {
    const rendered = renderType(records, byName.get("union02")!);
    expect(rendered).toContain("union union02");
    // The YAML golden had an inferred struct{B}; the record carries B as a
    // plain arm — regenerated golden must NOT contain the fabricated struct
    expect(rendered).toContain("ULONG B;");
  });
});

describe("G5: T_NOTYPE argument slots", () => {
  // Old PDBs (10240-era) emit an arglist of [0] for a `f(void)` procedure.
  // 0 is T_NOTYPE, not a type index: it must collapse to an empty parameter
  // list, never render as "/* unresolved 0x0 */".
  const records = new Map<number, PdbRecord>([
    [102, { typeIndex: 102, kind: "pointer", underlying_type: 103, data: [] }],
    [103, { typeIndex: 103, kind: "procedure", underlying_type: 3, data: [104, 0] }],
    [104, { typeIndex: 104, kind: "arglist", data: [0] }],
  ]);

  it("renders an empty parameter list", () => {
    const rendered = renderType(records, 103);
    expect(rendered).toBe("VOID (%FIELD%)() ");
    expect(rendered).not.toContain("unresolved");
  });

  it("keeps real parameters numbered from 1", () => {
    const mixed = new Map(records);
    mixed.set(104, { typeIndex: 104, kind: "arglist", data: [0, 0x22] });
    const rendered = renderType(mixed, 103);
    expect(rendered).toBe("VOID (%FIELD%)(ULONG arg1) ");
  });
});
