/**
 * Identify an in-browser dropped file before parsing: a PE (Windows binary)
 * carries the machine type and, when present, the RSDS debug entry naming the
 * PDB it was built against; a PDB carries its identity from the decoder's
 * `pdbIdentify`; anything else is unknown.
 *
 * The PE reads mirror `ingestion/src/probe/pe-debug-dir.ts`
 * (`peMachineType` / `parsePdbDebugEntry`) because `@dante/ingestion/pure`
 * is not a dependency of the site package yet. They are the same layout
 * walk, kept minimal and dependency-free so the site stays a static SPA.
 */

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

const IMAGE_DEBUG_TYPE_CODEVIEW = 2;
const CV_SIGNATURE_RSDS = 0x53445352; // "RSDS"
const PE_SIGNATURE = 0x00004550; // "PE\0\0"

function readU16(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8);
}

function readU32(b: Uint8Array, o: number): number {
  return ((b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0);
}

function isMz(b: Uint8Array): boolean {
  return b.length >= 2 && b[0] === 0x4d && b[1] === 0x5a;
}

/** True when `b` starts with MZ and its e_lfanew points at a PE\0\0 signature. */
function hasPeSignature(b: Uint8Array): boolean {
  if (!isMz(b) || b.length < 0x40) return false;
  const peOff = readU32(b, 0x3c);
  if (peOff === 0 || peOff + 4 > b.length) return false;
  return readU32(b, peOff) === PE_SIGNATURE;
}

/**
 * The PE machine header (IMAGE_FILE_HEADER.Machine): 0x8664 = x64,
 * 0xaa64 = ARM64, 0x14c = x86. Mirrors `peMachineType`.
 */
function peMachineType(file: Uint8Array): number {
  const peOff = readU32(file, 0x3c);
  return readU16(file, peOff + 4);
}

function rvaToFileOff(
  b: Uint8Array,
  sectionTableOff: number,
  numSections: number,
  rva: number,
): number | null {
  let off = sectionTableOff;
  for (let i = 0; i < numSections; i++, off += 40) {
    const virtualSize = readU32(b, off + 8);
    const virtualAddress = readU32(b, off + 12);
    const sizeOfRawData = readU32(b, off + 16);
    const pointerToRawData = readU32(b, off + 20);
    if (rva >= virtualAddress && rva < virtualAddress + Math.max(virtualSize, sizeOfRawData)) {
      return pointerToRawData + (rva - virtualAddress);
    }
  }
  return null;
}

interface RsdsDebugEntry {
  guid: string;
  age: number;
  pdbName: string;
}

/**
 * Walk the debug directory for the RSDS CodeView entry — mirrors
 * `parsePdbDebugEntry`, returning null instead of throwing when absent or
 * malformed so a PE without a PDB name is still identified.
 */
function readRsdsEntry(file: Uint8Array): RsdsDebugEntry | null {
  const peOff = readU32(file, 0x3c);
  const isPe32Plus = readU16(file, peOff + 24) === 0x20b;
  const numSections = readU16(file, peOff + 6);
  const optHeaderSize = readU16(file, peOff + 20);
  const sectionTableOff = peOff + 4 + 20 + optHeaderSize;

  // DataDirectory starts at optional-header offset 112 (PE32+) / 96 (PE32);
  // entry [6] (debug) adds 6 * 8 bytes.
  const debugDirFieldOff = peOff + 24 + (isPe32Plus ? 112 : 96) + 48;
  const debugRva = readU32(file, debugDirFieldOff);
  const debugSize = readU32(file, debugDirFieldOff + 4);
  if (debugRva === 0 || debugSize === 0) return null;

  const dirOff = rvaToFileOff(file, sectionTableOff, numSections, debugRva);
  if (dirOff == null) return null;
  const dirEnd = Math.min(dirOff + debugSize, file.length);

  let off = dirOff;
  while (off + 28 <= dirEnd) {
    const type = readU32(file, off + 12);
    const size = readU32(file, off + 16);
    const addr = readU32(file, off + 20);
    const ptr = readU32(file, off + 24);
    off += 28;

    if (type !== IMAGE_DEBUG_TYPE_CODEVIEW || size === 0) continue;

    const dataOff = ptr !== 0 ? ptr : rvaToFileOff(file, sectionTableOff, numSections, addr);
    if (dataOff == null || dataOff + 24 > file.length) continue;
    if (readU32(file, dataOff) !== CV_SIGNATURE_RSDS) continue;

    const g = dataOff + 4;
    const d1 = readU32(file, g);
    const d2 = readU16(file, g + 4);
    const d3 = readU16(file, g + 6);
    const data4: string[] = [];
    for (let i = 8; i < 16; i++) data4.push((file[g + i]! & 0xff).toString(16).padStart(2, "0"));
    const guid =
      d1.toString(16).padStart(8, "0") + "-" +
      d2.toString(16).padStart(4, "0") + "-" +
      d3.toString(16).padStart(4, "0") + "-" +
      data4.slice(0, 2).join("") + "-" +
      data4.slice(2).join("");
    const age = readU32(file, g + 16);

    const nameOff = g + 20;
    let len = 0;
    while (nameOff + len < file.length && file[nameOff + len] !== 0) len++;
    let pdbName = "";
    for (let i = 0; i < len; i++) pdbName += String.fromCharCode(file[nameOff + i]!);

    return { guid, age, pdbName };
  }
  return null;
}

function identifyPe(bytes: Uint8Array): Identification {
  const machine = peMachineType(bytes);
  const entry = readRsdsEntry(bytes);
  return {
    kind: "pe",
    machine,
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
