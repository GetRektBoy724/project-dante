import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { vergilize } from "../src/vergilize/vergilize.js";
import { flattenType } from "../src/flatten/flatten.js";
import type { PdbEnvelope, Record as PdbRecord } from "@dante/shared";

/**
 * G1 — synthetic goldens. Every synthetic-decoder fixture (the Java golden
 * corpus, exported one-way) must survive vergilize + flatten back into the
 * Vergilius dump shape with its original rows: names, type indices,
 * offsets, and ordinals preserved exactly.
 *
 * This is the gate: it must pass before any real-PDB work merges.
 */

const FIXTURES = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "synthetic-decoder");

function loadEnvelope(): PdbEnvelope {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".json"));
  // Build one envelope from all synthetic cases: each case's types are
  // records; typeIndex = the case's own id space.
  const records: PdbRecord[] = [];
  for (const file of files) {
    const doc = JSON.parse(readFileSync(join(FIXTURES, file), "utf-8"));
    const cases = Array.isArray(doc) ? doc : [doc];
    for (const c of cases) {
      records.push({
        typeIndex: c.typeIndex,
        kind: c.kind,
        name: c.typeName,
        forwardDecl: false,
        sizeof: c.sizeof,
        underlying_type:
          c.kind === "pointer"
            ? (c.data[0]?.id ?? undefined)
            : c.kind === "enum"
              ? (c.data[0]?.id ?? undefined)
              : undefined,
        fields: c.data.length > 0 ? c.typeIndex + 10_000 : undefined,
        data: c.kind === "pointer" ? [] : [],
      });
      if (c.data.length > 0) {
        records.push({
          typeIndex: c.typeIndex + 10_000,
          kind: "fieldlist",
          name: null,
          forwardDecl: undefined,
          sizeof: undefined,
          underlying_type: undefined,
          fields: undefined,
          data: c.data.map((row: Record<string, unknown>) =>
            c.kind === "enum"
              ? {
                  // enum members: value rides the offset column; id is the
                  // underlying type's index
                  name: row.name as string,
                  value: String(row.offset as number),
                  ordinal: row.ordinal as number,
                  typeIndex: row.id as number,
                }
              : {
                  name: row.name as string,
                  typeIndex: row.id as number,
                  offset: row.offset as number,
                  ordinal: row.ordinal as number,
                },
          ),
        });
      }
    }
  }
  return {
    schemaVersion: 1,
    pdbGuid: "12345678-1234-1234-1234-123456789abc",
    pdbAge: 1,
    declaredTypeCount: records.length,
    records: records as never,
    publics: [],
  };
}

describe("G1: synthetic goldens through vergilize + flatten", () => {
  const envelope = loadEnvelope();
  const db = vergilize(envelope);

  it("vergilize materializes every corpus case", () => {
    // every named struct/union/enum landed in byName
    const named = envelope.records.filter(
      (r) => r.name && ["struct", "union", "enum"].includes(r.kind),
    );
    expect(db.byName.size).toBe(named.length);
    expect(named.length).toBeGreaterThanOrEqual(12); // the 12-golden core
  });

  // One test per fixture case — a diff in any case fails the gate.
  for (const file of readdirSync(FIXTURES).sort()) {
    const caseName = file.replace(/\.json$/, "");
    if (caseName === "MANIFEST") continue;
    it(`case ${caseName} round-trips rows exactly`, () => {
      const doc = JSON.parse(readFileSync(join(FIXTURES, file), "utf-8"));
      for (const c of Array.isArray(doc) ? doc : [doc]) {
        if (["struct", "union", "enum"].includes(c.kind)) {
          const flat = flattenType(db, envelope, c.typeName);
          expect(flat, `type ${c.typeName} must flatten`).not.toBeNull();
          expect(flat!.kind).toBe(c.kind);
          expect(flat!.name).toBe(c.typeName);
          expect(flat!.id).toBe(c.typeIndex);
          expect(flat!.data.map((f) => [f.name, f.id, f.offset, f.ordinal])).toEqual(
            (c.data as Array<{ name: string; id: number; offset: number; ordinal: number }>).map(
              (r) => [r.name, r.id, r.offset, r.ordinal],
            ),
          );
        } else {
          // base/pointer cases: the record must exist and carry its shape
          const rec = envelope.records.find((r) => r.name === c.typeName);
          expect(rec, `record ${c.typeName} must exist`).toBeDefined();
          expect(rec!.kind).toBe(c.kind);
          expect(rec!.sizeof).toBe(c.sizeof);
        }
      }
    });
  }
});
