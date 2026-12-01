import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * G3 — real-PDB tree goldens (offline form). The goldens and their oracle
 * views (the crate's direct dump, produced by scripts/g3-generate.ts as an
 * explicit regen step — NEVER in CI) must agree member-by-member:
 * name, offset, and type index (with the bitfield canonicalization rule:
 * bitfield member rows carry the UNDERLYING type, the oracle reports the
 * bitfield record — resolved through the committed envelope-free mapping
 * in oracle.json's own indices).
 */

const DIR = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "real-pdb-tree");

interface OracleType {
  name: string;
  kind: string;
  sizeof: number;
  members: { name: string; offset: number; typeIndex: number; sizeof: number }[];
}

interface Golden {
  provenance: { build: string; pdbGuid: string; typeIndex: number };
  name: string;
  id: number;
  kind: "struct" | "union" | "enum" | "base" | "pointer" | "array";
  sizeof: number;
  data: { name: string; id: number; offset: number; ordinal: number; bitfieldWidth?: number }[];
}

describe("G3: real-PDB tree goldens vs oracle (offline)", () => {
  const set = JSON.parse(readFileSync(join(DIR, "SET.json"), "utf-8")) as string[];
  const oracleList = JSON.parse(readFileSync(join(DIR, "oracle.json"), "utf-8")) as OracleType[];
  const oracleBy = new Map(oracleList.map((o) => [o.name, o]));

  it("the golden set has 10 members and all files exist", () => {
    expect(set).toHaveLength(10);
    for (const name of set) {
      expect(existsSync(join(DIR, `${name}.json`)), `${name}.json`).toBe(true);
    }
    expect(oracleBy.size).toBe(10);
  });

  for (const name of set) {
    it(`${name}: members agree with the oracle view`, () => {
      const golden: Golden = JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf-8"));
      const orc = oracleBy.get(name)!;

      expect(golden.kind).toBe(orc.kind);
      expect(golden.sizeof).toBe(orc.sizeof);
      expect(golden.name).toBe(orc.name);
      // provenance must be present (build, GUID, type index)
      expect(golden.provenance.pdbGuid).toMatch(/^[0-9a-f-]{36}$/);
      expect(golden.provenance.build.length).toBeGreaterThan(0);
      expect(golden.id).toBe(golden.provenance.typeIndex);

      expect(golden.data).toHaveLength(orc.members.length);
      for (let i = 0; i < orc.members.length; i++) {
        const g = golden.data[i]!;
        const m = orc.members[i]!;
        expect(g.name).toBe(m.name);
        expect(g.offset).toBe(m.offset);
        // type index: bitfield members' golden id is the UNDERLYING type;
        // the oracle reports the bitfield record — neither is wrong, the
        // canonical form is asserted by the generator (this file cannot
        // resolve it offline, so non-bitfield members must match exactly)
        expect(g.id).toBe(m.typeIndex);
      }

      // ordinals are dense 0..n-1
      expect(golden.data.map((d) => d.ordinal)).toEqual(golden.data.map((_, i) => i));
    });
  }
});
