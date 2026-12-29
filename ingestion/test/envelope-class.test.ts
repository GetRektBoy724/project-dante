import { describe, it, expect } from "vitest";
import type { PdbEnvelope } from "@dante/shared";
import { classifyEnvelope } from "../src/envelope-class.js";

const GUID = "12345678-1234-1234-1234-123456789abc";

function env(recordKinds: string[], publics: unknown[] = []): PdbEnvelope {
  return {
    schemaVersion: 1,
    pdbGuid: GUID,
    pdbAge: 1,
    declaredTypeCount: recordKinds.length,
    records: recordKinds.map((kind, i) => ({
      typeIndex: 4096 + i,
      kind: kind as never,
      data: [],
    })),
    publics: publics as never,
  };
}

function pub(name: string): { name: string; rva: number; section: number; isFunction: boolean } {
  return { name, rva: 0x1000, section: 1, isFunction: true };
}

describe("classifyEnvelope", () => {
  it("classifies a PDB with neither records nor publics as empty", () => {
    expect(classifyEnvelope(env([], []))).toEqual({
      kind: "empty",
      types: 0,
      symbols: 0,
      unknown: 0,
    });
  });

  it("classifies a PDB with publics but no records as symbols-only", () => {
    expect(classifyEnvelope(env([], [pub("KiInitializeKernel")]))).toEqual({
      kind: "symbols-only",
      types: 0,
      symbols: 1,
      unknown: 0,
    });
  });

  it("classifies a PDB with records and no publics as types", () => {
    expect(classifyEnvelope(env(["struct", "fieldlist"], []))).toEqual({
      kind: "types",
      types: 2,
      symbols: 0,
      unknown: 0,
    });
  });

  it("classifies a PDB with both records and publics as types", () => {
    expect(classifyEnvelope(env(["struct"], [pub("A"), pub("B")]))).toEqual({
      kind: "types",
      types: 1,
      symbols: 2,
      unknown: 0,
    });
  });

  it("counts unknown records and still classifies non-empty records as types", () => {
    expect(classifyEnvelope(env(["unknown", "unknown"], []))).toEqual({
      kind: "types",
      types: 2,
      symbols: 0,
      unknown: 2,
    });
  });
});
