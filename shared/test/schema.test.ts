import { describe, it, expect } from "vitest";
import { Dump, PdbEnvelope, FORMAT_VERSION } from "../src/index.js";

const validDump = {
  format: FORMAT_VERSION,
  revision: 0,
  family: "Windows 11",
  osname: "24H2",
  buildnumber: "10.0.26100.1742",
  arch: "x64",
  timestamp: 1719000000,
  pdbGuid: "12345678-1234-1234-1234-123456789abc",
  pdbAge: 1,
  buildHash: "a".repeat(64),
  types: [
    {
      name: "__unnamed@_KPCR+3",
      id: 4096,
      kind: "union",
      sizeof: 8,
      data: [
        { name: "All", id: 74, offset: 0, ordinal: 0 },
        { name: "Dirty", id: 74, offset: 0, ordinal: 1, bitfieldWidth: 1, storageOffset: 0 },
      ],
    },
    {
      name: "LIST_ENTRY",
      id: 4100,
      kind: "struct",
      sizeof: 16,
      data: [
        { name: "Flink", id: 4101, offset: 0, ordinal: 0 },
        { name: "Blink", id: 4101, offset: 8, ordinal: 1 },
      ],
    },
  ],
  symbols: [
    { name: "KiInitializeKernel", rva: 0x1483a0, section: ".text" },
    { name: "MmPagedPoolEnd", rva: 0x34c2d0, section: ".data" },
  ],
};

describe("dump schema (the seam)", () => {
  it("accepts a valid dump", () => {
    expect(Dump.safeParse(validDump).success).toBe(true);
  });

  it("rejects an unsupported format major", () => {
    expect(Dump.safeParse({ ...validDump, format: 99 }).success).toBe(false);
  });

  it("rejects a bad PDB GUID", () => {
    expect(Dump.safeParse({ ...validDump, pdbGuid: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects a bad build hash length", () => {
    expect(Dump.safeParse({ ...validDump, buildHash: "abc" }).success).toBe(false);
  });

  it("rejects negative offsets and ordinals", () => {
    const bad = structuredClone(validDump);
    bad.types[0].data[0].offset = -4;
    expect(Dump.safeParse(bad).success).toBe(false);
  });

  it("defaults empty data and symbols arrays", () => {
    const { symbols: _symbols, ...rest } = validDump;
    const parsed = Dump.parse({
      ...rest,
      types: [{ name: "X", id: 1, kind: "base", sizeof: 4 }],
    });
    expect(parsed.types[0].data).toEqual([]);
    expect(parsed.symbols).toEqual([]);
  });

  it("accepts anonymous position-qualified names without extra constraints", () => {
    const parsed = Dump.parse(validDump);
    expect(parsed.types[0].name).toBe("__unnamed@_KPCR+3");
  });

  it("carries bitfield identity fields", () => {
    const parsed = Dump.parse(validDump);
    const bitfield = parsed.types[0].data[1];
    expect(bitfield.bitfieldWidth).toBe(1);
    expect(bitfield.storageOffset).toBe(0);
  });
});

describe("record envelope schema", () => {
  it("accepts decoded records plus unknown opaque records", () => {
    const env = {
      schemaVersion: 1,
      pdbGuid: "12345678-1234-1234-1234-123456789abc",
      pdbAge: 1,
      declaredTypeCount: 2,
      records: [
        { typeIndex: 4100, kind: "struct", name: "LIST_ENTRY", forwardDecl: false, sizeof: 16, data: [] },
        { typeIndex: 4101, kind: "unknown", unknown: { kind: "unknown", leafId: 0x1506, raw: "3caaaa" } },
      ],
      publics: [],
    };
    const parsed = PdbEnvelope.parse(env);
    expect(parsed.records[1].kind).toBe("unknown");
    expect(parsed.records[1].unknown?.leafId).toBe(0x1506);
  });

  it("rejects an unknown record kind outside the enum", () => {
    const env = {
      schemaVersion: 1,
      pdbGuid: "12345678-1234-1234-1234-123456789abc",
      pdbAge: 1,
      declaredTypeCount: 1,
      records: [{ typeIndex: 0, kind: "telepathy" }],
      publics: [],
    };
    expect(PdbEnvelope.safeParse(env).success).toBe(false);
  });
});
