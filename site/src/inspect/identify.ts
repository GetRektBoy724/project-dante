/**
 * Identify an in-browser dropped file before parsing: a PE (Windows binary)
 * carries the machine type and, when present, the RSDS debug entry naming the
 * PDB it was built against; a PDB carries its identity from the decoder's
 * `pdbIdentify`; anything else is unknown.
 *
 * The PE reads are the pipeline's own (`peMachineType` / `parsePdbDebugEntry`
 * from `@dante/ingestion/pure`), so the site and the pipeline cannot drift
 * apart on the PE layout.
 */
import { parsePdbDebugEntry, peMachineType } from "@dante/ingestion/pure";

/** Identity the decoder returns for a PDB — matches `PdbIdentity` in `@dante/ingestion/pure`. */
export interface PdbIdentity {
  guid: string;
  age: number;
  machine: number;
  declaredTypes: number;
}

export type Identification =
  | { kind: "pe"; machine: number; pdbName: string | null; guid: string | null; age: number | null }
  | { kind: "pdb"; guid: string; age: number; machine: number; declaredTypes: number }
  | { kind: "unknown" };

const PE_SIGNATURE = 0x00004550; // "PE\0\0"

function readU32(b: Uint8Array, o: number): number {
  return ((b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0);
}

function hasPeSignature(b: Uint8Array): boolean {
  if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return false;
  const peOff = readU32(b, 0x3c);
  if (peOff === 0 || peOff + 4 > b.length) return false;
  return readU32(b, peOff) === PE_SIGNATURE;
}

function identifyPe(bytes: Uint8Array): Identification {
  let entry: { pdbName: string; guid: string; age: number } | null = null;
  try {
    entry = parsePdbDebugEntry(bytes);
  } catch {
    // no RSDS entry, or a malformed one: the PE is still identified by machine
  }
  return {
    kind: "pe",
    machine: peMachineType(bytes),
    pdbName: entry?.pdbName ?? null,
    guid: entry?.guid ?? null,
    age: entry?.age ?? null,
  };
}

function identifyPdb(bytes: Uint8Array, pdbIdentify: (bytes: Uint8Array) => PdbIdentity): Identification {
  try {
    const id = pdbIdentify(bytes);
    return {
      kind: "pdb",
      guid: id.guid,
      age: id.age,
      machine: id.machine,
      declaredTypes: id.declaredTypes,
    };
  } catch {
    return { kind: "unknown" };
  }
}

export function identifyBytes(
  bytes: Uint8Array,
  pdbIdentify: (bytes: Uint8Array) => PdbIdentity,
): Identification {
  if (hasPeSignature(bytes)) return identifyPe(bytes);
  return identifyPdb(bytes, pdbIdentify);
}
