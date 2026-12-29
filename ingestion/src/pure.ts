/**
 * Browser-safe barrel for the in-browser PDB parser. Every module re-exported
 * here is pure TypeScript with no Node built-ins in its transitive closure;
 * test/pure-barrel.test.ts enforces that by walking the import graph.
 *
 * Deliberately absent: storage/dump.ts (imports node:crypto) and anything
 * from storage/ or discovery/ — those remain Node/CLI-only.
 */

export { vergilize } from "./vergilize/vergilize.js";
export { flattenAll } from "./flatten/flatten.js";
export { renderType } from "./render/render.js";
export { checkInvariants, reportIsClean } from "./invariants/invariants.js";
export { classifyEnvelope } from "./envelope-class.js";
export { parsePdbDebugEntry, peMachineType } from "./probe/pe-debug-dir.js";
export { loadModule, instantiateModule, assemble, unpackPublics } from "./wasm/client.js";
export type { DanteModule, DanteImportObject, PdbIdentity, PublicRow, TypesPart, WasmEnvelope, DecodedPdb, PdbInput } from "./wasm/client.js";
