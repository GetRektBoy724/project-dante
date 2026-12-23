import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { RENDER_ARTIFACTS } from "@dante/shared";
import type { Record as PdbRecord, PdbEnvelope } from "@dante/shared";
import { renderType } from "../src/render/render.js";

/**
 * G6 — real-PDB golden gate.
 *
 * G5 renders a hand-built synthetic envelope: it never exercises real TPI
 * shapes (primitives below 0x1000, standalone bitfield records, flattened
 * anonymous unions, forward-declared element types). That gap let broken
 * output ship: `/* unresolved 0x22 *\/` fields, unparsed bitfields, and
 * missing union reconstruction all passed CI.
 *
 * This gate renders the committed REAL envelope for 10.0.28000.3614 and
 * requires:
 *   1. byte-identical output for the types captured from vergilius.com
 *      (shared/test/fixtures/vergilius-goldens.json),
 *   2. no rendering artifact in ANY aggregate of the build.
 */

const FIXTURES = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures");
const ENVELOPE_GZ = join(FIXTURES, "real-envelope-10.0.28000.3614.json.gz");
const GOLDENS = join(FIXTURES, "vergilius-goldens.json");

interface GoldenFile {
  goldens: Record<string, string>;
  drift: { types: string[] };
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

function loadEnvelope(): { records: Map<number, PdbRecord>; byName: Map<string, number>; types: string[] } {
  const env = JSON.parse(gunzipSync(readFileSync(ENVELOPE_GZ)).toString("utf-8")) as PdbEnvelope;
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

describe("G6: real-PDB renderer gate", () => {
  const { records, byName, types } = loadEnvelope();
  const golden = JSON.parse(readFileSync(GOLDENS, "utf-8")) as GoldenFile;

  it("envelope fixture is the real build", () => {
    expect(records.size).toBeGreaterThan(10_000);
    expect(byName.get("_EPROCESS")).toBeDefined();
  });

  for (const [name, expected] of Object.entries(golden.goldens)) {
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
});
