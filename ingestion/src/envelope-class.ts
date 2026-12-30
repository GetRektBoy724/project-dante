import type { PdbEnvelope } from "@dante/shared";

/**
 * PDB envelope classification. Real Windows PDBs are not all alike:
 * netio.sys and ci.dll legitimately carry public symbols and zero type
 * records ("symbols-only"), while a PDB with neither is a decode failure.
 * The browser path and the ingest alarm both need one shared answer to
 * "what kind of PDB did we just decode?" — this is it.
 */
export type EnvelopeKind = "types" | "symbols-only" | "empty";

export interface EnvelopeClass {
  kind: EnvelopeKind;
  types: number;
  symbols: number;
  unknown: number;
}

export function classifyEnvelope(env: PdbEnvelope): EnvelopeClass {
  const types = env.records.length;
  const symbols = env.publics.length;
  const unknown = env.records.filter((r) => r.kind === "unknown").length;

  const kind: EnvelopeKind =
    types === 0
      ? symbols > 0
        ? "symbols-only"
        : "empty"
      : "types";

  return { kind, types, symbols, unknown };
}
