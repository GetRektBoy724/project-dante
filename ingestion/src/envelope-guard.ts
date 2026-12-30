import type { PdbEnvelope } from "@dante/shared";
import { classifyEnvelope, type EnvelopeClass } from "./envelope-class.js";

/**
 * The ingest scripts' response to an envelope classification. Kept out of
 * the scripts so the decision is unit-testable without spawning the Rust
 * decoder or touching the store.
 *
 * - empty: fail the build — the decoder produced neither types nor symbols
 * - symbols-only: a valid build (netio.sys, ci.dll); log it and publish
 * - types: ordinary build; no behavioural change
 */
export type EnvelopePolicy =
  | { action: "fail"; detail: string }
  | { action: "symbols-only"; notice: string }
  | { action: "proceed" };

export function envelopePolicy(cls: EnvelopeClass): EnvelopePolicy {
  switch (cls.kind) {
    case "empty":
      return { action: "fail", detail: "PDB carries neither types nor symbols" };
    case "symbols-only":
      return {
        action: "symbols-only",
        notice: `symbols-only PDB (${cls.symbols} symbols, 0 type records) — publishing symbol-only dump`,
      };
    case "types":
      return { action: "proceed" };
  }
}

export function envelopeDecision(env: PdbEnvelope): EnvelopePolicy {
  return envelopePolicy(classifyEnvelope(env));
}
