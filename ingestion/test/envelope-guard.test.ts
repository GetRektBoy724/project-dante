import { describe, it, expect } from "vitest";
import type { PdbEnvelope } from "@dante/shared";
import { classifyEnvelope } from "../src/envelope-class.js";
import { envelopeDecision, envelopePolicy } from "../src/envelope-guard.js";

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

describe("envelope guard decision", () => {
  it("fails empty PDBs with the standing detail message", () => {
    expect(envelopeDecision(env([], []))).toEqual({
      action: "fail",
      detail: "PDB carries neither types nor symbols",
    });
  });

  it("logs symbols-only PDBs explicitly but keeps publishing", () => {
    const decision = envelopeDecision(env([], [pub("KiInitializeKernel"), pub("KiServiceTable")]));
    expect(decision.action).toBe("symbols-only");
    if (decision.action === "symbols-only") {
      expect(decision.notice).toContain("symbols-only");
      expect(decision.notice).toContain("2 symbols");
    }
  });

  it("leaves type-bearing PDBs unchanged", () => {
    expect(envelopeDecision(env(["struct", "fieldlist"], [pub("A")]))).toEqual({ action: "proceed" });
  });

  it("agrees with explicit classifyEnvelope + envelopePolicy composition", () => {
    const envelope = env(["struct"], [pub("A"), pub("B")]);
    expect(envelopeDecision(envelope)).toEqual(envelopePolicy(classifyEnvelope(envelope)));
  });
});
