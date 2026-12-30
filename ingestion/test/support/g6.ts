import { it, expect, beforeAll } from "vitest";
import type { Record as PdbRecord, PdbEnvelope } from "@dante/shared";
import { RENDER_ARTIFACTS } from "@dante/shared";
import { renderType } from "../../src/render/render.js";

/**
 * G6 — real-PDB golden gate.
 *
 * G5 renders a hand-built synthetic envelope: it never exercises real TPI
 * shapes (primitives below 0x1000, standalone bitfield records, flattened
 * anonymous unions, forward-declared element types). That gap let broken
 * output ship: `/* unresolved 0x22 *\/` fields, unparsed bitfields, and
 * missing union reconstruction all passed CI.
 *
 * The gate takes a REAL envelope for 10.0.28000.3614 and requires:
 *   1. byte-identical output for the types captured from vergilius.com
 *      (shared/test/fixtures/vergilius-goldens.json),
 *   2. no rendering artifact in ANY aggregate of the build.
 *
 * `runG6` registers the assertions against whichever envelope it is given,
 * so the same gate runs over the committed CLI envelope (g6-vergilius) and
 * over a WASM-produced envelope (wasm-g6) without being weakened or copied.
 */

export interface G6EnvelopeIndex {
  records: Map<number, PdbRecord>;
  byName: Map<string, number>;
  types: string[];
}

const ARTIFACTS: readonly string[] = RENDER_ARTIFACTS;

/**
 * Normalization applied to BOTH sides: strips trailing whitespace and
 * repairs documented upstream Vergilius defects (its ENUM/UNION renderer
 * omits the space before a modifier: "unionvolatile X"). Our output keeps
 * the correct form; the golden comparison tolerates the upstream bug.
 */
function normalize(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/unionvolatile /g, "volatile union ")
    .replace(/enumvolatile /g, "volatile enum ")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

/**
 * Strips OUR renderer extensions from a render, leaving exactly what
 * Vergilius's renderer would have emitted. The golden comparison runs on
 * the stripped form: everything Vergilius has must still be present —
 * nothing dropped or reworded — while Dante-side annotations (bit
 * positions) are free additions the gate does not penalize. The gate is a
 * loss-protection contract, not a feature freeze.
 */
function stripDanteExtensions(text: string): string {
  return normalize(
    text
      // bitfield placement comments: "…:1; /* bits 0-0 */ //0x1f0"
      .replace(/\s*\/\* bits \d+-\d+ \*\//g, ""),
  );
}

export function indexEnvelope(env: PdbEnvelope): G6EnvelopeIndex {
  const records = new Map<number, PdbRecord>(env.records.map((r) => [r.typeIndex, r] as const));
  const byName = new Map<string, number>();
  const types: string[] = [];
  for (const [ti, r] of records) {
    if (r.name && !r.forwardDecl && (r.kind === "struct" || r.kind === "union" || r.kind === "enum")) {
      byName.set(r.name, ti);
      types.push(r.name);
    }
  }
  return { records, byName, types };
}

/** Registers every G6 assertion against the envelope env yields. Call inside a describe; env is read in beforeAll, so a skipped describe never decodes. */
export function runG6(env: () => PdbEnvelope, goldens: Record<string, string>): void {
  let records: Map<number, PdbRecord>;
  let byName: Map<string, number>;
  let types: string[];
  beforeAll(() => {
    ({ records, byName, types } = indexEnvelope(env()));
  });

  it("envelope is the real build", () => {
    expect(records.size).toBeGreaterThan(10_000);
    expect(byName.get("_EPROCESS")).toBeDefined();
  });

  for (const [name, expected] of Object.entries(goldens)) {
    it(`${name} carries everything the vergilius.com capture has (Dante annotations stripped)`, () => {
      const ti = byName.get(name);
      expect(ti, `${name} present in the real envelope`).toBeDefined();
      expect(stripDanteExtensions(renderType(records, ti!))).toBe(normalize(expected));
    });
  }

  it("no aggregate renders with an artifact marker", () => {
    const offenders: string[] = [];
    for (const name of types) {
      if (name.startsWith("<")) continue;
      const rendered = renderType(records, byName.get(name)!);
      const hit = ARTIFACTS.find((a) => rendered.includes(a));
      if (hit) offenders.push(`${name}: ${hit}`);
    }
    expect(offenders.slice(0, 20)).toEqual([]);
  });
}
