import { PdbDebugEntry } from "../symsrv/symsrv.js";

/**
 * Reads the PE debug directory from an already-downloaded buffer and extracts
 * the RSDS CodeView entry (PDB name, GUID, age). ntoskrnl PDBs are found via
 * CodeView RSDS entries, not PDB 2.0 or misc entries.
 */

const IMAGE_DEBUG_TYPE_CODEVIEW = 2;
const CV_SIGNATURE_RSDS = 0x53445352; // "RSDS"

class Reader {
  constructor(private readonly b: Uint8Array, private readonly o = 0) {}
  u16(): number { return this.b[this.o] | (this.b[this.o + 1] << 8); }
  u32(): number { return (this.b[this.o] | (this.b[this.o + 1] << 8) | (this.b[this.o + 2] << 16) | (this.b[this.o + 3] << 24)) >>> 0; }
  skip(n: number): Reader { return new Reader(this.b, this.o + n); }
  get offset(): number { return this.o; }
  ascii(n: number): string {
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.b[this.o + i]);
    return s;
  }
}

function hexByte(x: number): string { return (x & 0xff).toString(16).padStart(2, "0"); }

/**
 * RSDS GUID layout: Data1 (u32 LE), Data2 (u16 LE), Data3 (u16 LE), Data4
 * (8 raw bytes). The canonical string form groups them 8-4-4-4-12.
 */
function readRSDS(reader: Reader): { guid: string; age: number; name: string; b: Uint8Array; nameOff: number } {
  const d = reader;
  const d1 = d.u32();
  const d2 = d.skip(4).u16();
  const d3 = d.skip(6).u16();
  const after = d.skip(8);
  const b = reader["b" as keyof Reader] as unknown as Uint8Array;
  const afterBase = reader.offset;
  const data4: string[] = [];
  for (let i = 8; i < 16; i++) data4.push(b[afterBase + i].toString(16).padStart(2, "0"));
  const guid =
    d1.toString(16).padStart(8, "0") + "-" +
    d2.toString(16).padStart(4, "0") + "-" +
    d3.toString(16).padStart(4, "0") + "-" +
    data4.slice(0, 2).join("") + "-" +
    data4.slice(2).join("");
  // GUID occupies d[0..16); age at d+16; name starts at d+20
  const age = after.skip(8).u32();
  const nameOff = after.skip(12).offset;
  return { guid, age, name: "", b: reader["b" as keyof Reader] as unknown as Uint8Array, nameOff };
}

/**
 * The PE machine header (IMAGE_FILE_HEADER.Machine): 0x8664 = x64,
 * 0xaa64 = ARM64, 0x14c = x86, 0x1c0 = ARM. The identity check for the
 * misattribution class — msdl's path for an x64 build can serve the ARM64
 * binary (observed on a band of 1809→24H2 LCUs), and a wrong-arch PDB
 * parses happily, so nothing else in the pipeline would notice.
 */
export function peMachineType(file: Uint8Array): number {
  const peOff = readU32(file, 0x3c);
  if (peOff === 0 || peOff > file.length) throw new Error("bad e_lfanew");
  if (readU32(file, peOff) !== 0x00004550) throw new Error("missing PE signature");
  return readU16(file, peOff + 4);
}

export function parsePdbDebugEntry(file: Uint8Array): PdbDebugEntry {
  const peOff = readU32(file, 0x3c);
  if (peOff === 0 || peOff > file.length) throw new Error("bad e_lfanew");
  if (readU32(file, peOff) !== 0x00004550) throw new Error("missing PE signature");

  const isPe32Plus = readU16(file, peOff + 24) === 0x20b;
  const numSections = readU16(file, peOff + 6);
  const optHeaderSize = readU16(file, peOff + 20);
  const sectionTableOff = peOff + 4 + 20 + optHeaderSize;

  // DataDirectory starts at optional-header offset 112 (PE32+) / 96 (PE32);
  // entry [6] (debug) adds 6 * 8 bytes.
  const debugDirFieldOff = peOff + 24 + (isPe32Plus ? 112 : 96) + 48;
  const debugRva = readU32(file, debugDirFieldOff);
  const debugSize = readU32(file, debugDirFieldOff + 4);
  if (debugRva === 0 || debugSize === 0) throw new Error("no debug directory");

  const dirOff = rvaToFileOff(file, sectionTableOff, numSections, debugRva);
  const dirEnd = dirOff + debugSize;

  let off = dirOff;
  while (off + 28 <= Math.min(dirEnd, file.length)) {
    const type = readU32(file, off + 12);
    const size = readU32(file, off + 16);
    const addr = readU32(file, off + 20);
    const ptr = readU32(file, off + 24);
    off += 28;

    if (type !== IMAGE_DEBUG_TYPE_CODEVIEW) continue;
    if (size === 0) continue;

    const dataOff = ptr !== 0 ? ptr : rvaToFileOff(file, sectionTableOff, numSections, addr);
    if (readU32(file, dataOff) !== CV_SIGNATURE_RSDS) continue;

    const g = readRSDS(new Reader(file, dataOff + 4));
    let len = 0;
    while (g.nameOff + len < file.length && file[g.nameOff + len] !== 0) len++;
    let pdbName = "";
    for (let i = 0; i < len; i++) pdbName += String.fromCharCode(file[g.nameOff + i]);

    return PdbDebugEntry.parse({ pdbName, guid: g.guid, age: g.age });
  }
  throw new Error("no RSDS CodeView debug entry found");
}

function readU16(b: Uint8Array, o: number): number { return b[o] | (b[o + 1] << 8); }
function readU32(b: Uint8Array, o: number): number { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

function rvaToFileOff(b: Uint8Array, sectionTableOff: number, numSections: number, rva: number): number {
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
  throw new Error(`rva 0x${rva.toString(16)} not in any section`);
}
