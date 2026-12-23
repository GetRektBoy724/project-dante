import { describe, it, expect } from "vitest";
import { vergilize, resolveType } from "../src/vergilize/vergilize.js";
import { flattenAll, flattenType } from "../src/flatten/flatten.js";
import type { PdbEnvelope } from "@dante/shared";

const GUID = "12345678-1234-1234-1234-123456789abc";

function env(records: unknown[], publics: unknown[] = []): PdbEnvelope {
  return {
    schemaVersion: 1,
    pdbGuid: GUID,
    pdbAge: 1,
    declaredTypeCount: records.length,
    records: records as never,
    publics: publics as never,
  };
}

describe("vergilize: forward-reference canonicalization", () => {
  const records = [
    { typeIndex: 4096, kind: "struct", name: "LIST_ENTRY", forwardDecl: true, sizeof: 0, data: [] },
    { typeIndex: 4100, kind: "fieldlist", data: [
      { name: "Flink", typeIndex: 4105, offset: 0, ordinal: 0 },
      { name: "Blink", typeIndex: 4105, offset: 8, ordinal: 1 },
    ] },
    { typeIndex: 4102, kind: "struct", name: "LIST_ENTRY", forwardDecl: false, sizeof: 16, fields: 4100, data: [] },
    { typeIndex: 4105, kind: "pointer", underlying_type: 4096, data: [] },
    { typeIndex: 4200, kind: "struct", name: "HOLDER", forwardDecl: false, sizeof: 16, fields: 4201, data: [] },
    { typeIndex: 4201, kind: "fieldlist", data: [
      { name: "List", typeIndex: 4096, offset: 0, ordinal: 0 }, // references the FWD (4096), not the def (4102)
    ] },
  ];

  it("maps fwd→def by name; refs through the fwd resolve to the def", () => {
    const db = vergilize(env(records));
    expect(db.byName.get("LIST_ENTRY")).toBe(4102);
    expect(db.nodes.get(4102)?.fields).toHaveLength(2);

    // HOLDER's member references 4096 (the fwd); resolution lands on the def
    const holder = db.nodes.get(4200)!;
    const resolved = resolveType(db, env(records), holder.fields[0].typeIndex);
    expect(resolved?.name).toBe("LIST_ENTRY");
    expect(resolved?.typeIndex).toBe(4102);
  });

  it("never-defined forward refs are tracked as opaque", () => {
    const withOrphan = env([
      ...records,
      { typeIndex: 4300, kind: "struct", name: "NEVER_DEFINED", forwardDecl: true, sizeof: 0, data: [] },
    ]);
    const db = vergilize(withOrphan);
    expect(db.opaqueForwardRefs.has(4300)).toBe(true);
    expect(db.byName.has("NEVER_DEFINED")).toBe(false);
  });
});

describe("vergilize: enums with values from fieldlist", () => {
  it("extracts constants with values", () => {
    const records = [
      { typeIndex: 5000, kind: "enum", name: "POOL_TYPE", forwardDecl: false, fields: 5001, data: [] },
      { typeIndex: 5001, kind: "fieldlist", data: [
        { name: "NonPaged", value: "0", ordinal: 0 },
        { name: "Paged", value: "1", ordinal: 1 },
      ] },
    ];
    const db = vergilize(env(records));
    const pool = db.nodes.get(5000)!;
    expect(pool.kind).toBe("enum");
    expect(pool.constants).toEqual([
      { name: "NonPaged", value: 0 },
      { name: "Paged", value: 1 },
    ]);
  });
});

describe("vergilize: bitfield members via standalone types", () => {
  it("resolves member → bitfield TYPE → underlying base + width", () => {
    const records = [
      { typeIndex: 34, kind: "base", name: "unsigned long", data: [] },
      { typeIndex: 4698, kind: "bitfield", underlying_type: 34, data: [1, 0] }, // length=1, position=0
      { typeIndex: 6000, kind: "struct", name: "FLAGS", forwardDecl: false, sizeof: 4, fields: 6001, data: [] },
      { typeIndex: 6001, kind: "fieldlist", data: [
        { name: "Dirty", typeIndex: 4698, offset: 0, ordinal: 0 },
      ] },
    ];
    const db = vergilize(env(records));
    const flags = db.nodes.get(6000)!;
    const f = flags.fields[0];
    expect(f.name).toBe("Dirty");
    expect(f.bitfieldWidth).toBe(1);
    // the member's resolved type index is the bitfield's UNDERLYING type
    expect(f.typeIndex).toBe(34);
  });

  it("carries the bit POSITION from the standalone record's data[1]", () => {
    const records = [
      { typeIndex: 34, kind: "base", name: "unsigned long", data: [] },
      { typeIndex: 4700, kind: "bitfield", underlying_type: 34, data: [3, 5] }, // length=3, position=5
      { typeIndex: 6000, kind: "struct", name: "FLAGS", forwardDecl: false, sizeof: 4, fields: 6001, data: [] },
      { typeIndex: 6001, kind: "fieldlist", data: [
        { name: "Partial", typeIndex: 4700, offset: 0, ordinal: 0 },
      ] },
    ];
    const db = vergilize(env(records));
    const f = db.nodes.get(6000)!.fields[0];
    expect(f.bitfieldWidth).toBe(3);
    expect(f.bitfieldPosition).toBe(5);
  });

  it("carries the position from INLINE bitfield rows (crate-stitched shape)", () => {
    const records = [
      { typeIndex: 34, kind: "base", name: "unsigned long", data: [] },
      { typeIndex: 6000, kind: "struct", name: "FLAGS2", forwardDecl: false, sizeof: 4, fields: 6001, data: [] },
      { typeIndex: 6001, kind: "fieldlist", data: [
        // shape (a): the row itself is the bitfield, length/position inline
        { kind: "bitfield", typeIndex: 34, length: 2, position: 6 },
      ] },
    ];
    const db = vergilize(env(records));
    const f = db.nodes.get(6000)!.fields[0];
    expect(f.bitfieldWidth).toBe(2);
    expect(f.bitfieldPosition).toBe(6);
  });
});

describe("flattenAll: canonical dedup across same-name defs", () => {
  it("emits ONE entry per name — the byName-canonical record, not the stub", () => {
    // two defs of _S: a stub (no fields, sizeof 0) then the real one
    const records = [
      { typeIndex: 100, kind: "fieldlist", data: [] },
      { typeIndex: 101, kind: "fieldlist", data: [
        { name: "A", typeIndex: 74, offset: 0, ordinal: 0 },
      ] },
      { typeIndex: 102, kind: "struct", name: "_S", forwardDecl: false, sizeof: 0, fields: 100, data: [] },
      { typeIndex: 103, kind: "struct", name: "_S", forwardDecl: false, sizeof: 4, fields: 101, data: [] },
      { typeIndex: 74, kind: "base", name: "unsigned long", sizeof: 4, data: [] },
    ];
    const env = {
      schemaVersion: 1, pdbGuid: GUID, pdbAge: 1,
      declaredTypeCount: records.length, records, publics: [],
    };
    const db = vergilize(env as never);
    const all = flattenAll(db, env as never);
    const s = all.filter((t) => t.name === "_S");
    expect(s).toHaveLength(1);
    expect(s[0]!.id).toBe(103); // the LAST def — byName canonical
    expect(s[0]!.sizeof).toBe(4);
    expect(s[0]!.data).toHaveLength(1);
    expect(s[0]!.data[0]!.name).toBe("A");
    // flattenType resolves through byName: same canonical record
    expect(flattenType(db, env as never, "_S")!.id).toBe(103);
  });
});

describe("vergilize: field order and offsets preserved", () => {
  it("keeps declaration order with absolute offsets", () => {
    const records = [
      { typeIndex: 7000, kind: "struct", name: "S", forwardDecl: false, sizeof: 24, fields: 7001, data: [] },
      { typeIndex: 7001, kind: "fieldlist", data: [
        { name: "A", typeIndex: 34, offset: 0, ordinal: 0 },
        { name: "B", typeIndex: 34, offset: 8, ordinal: 1 },
        { name: "C", typeIndex: 34, offset: 16, ordinal: 2 },
      ] },
      { typeIndex: 34, kind: "base", name: "unsigned long", data: [] },
    ];
    const db = vergilize(env(records));
    const s = db.nodes.get(7000)!;
    expect(s.fields.map((f) => [f.name, f.offset])).toEqual([
      ["A", 0], ["B", 8], ["C", 16],
    ]);
  });
});
