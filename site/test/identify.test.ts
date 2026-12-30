import { describe, it, expect, vi } from "vitest";
import { identifyBytes } from "../src/inspect/identify.js";
import type { PdbIdentity } from "../src/inspect/identify.js";

function writeU16(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
}

function writeU32(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}

function writeAscii(b: Uint8Array, o: number, s: string): void {
  for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i);
}

interface SyntheticDebug {
  data1: number;
  data2: number;
  data3: number;
  data4: readonly number[];
  age: number;
  name: string;
}

function syntheticPe(machine: number, debug?: SyntheticDebug): Uint8Array {
  const peOff = 0x80;
  const optSize = 240;
  const sectionTableOff = peOff + 24 + optSize;
  const rawPtr = 0x400;
  const debugRva = 0x1000;
  const debugSize = 28;
  const rsdsOff = rawPtr + debugSize;
  const b = new Uint8Array(0x600);

  b[0] = 0x4d; // "M"
  b[1] = 0x5a; // "Z"
  writeU32(b, 0x3c, peOff);
  writeU32(b, peOff, 0x00004550); // "PE\0\0"
  writeU16(b, peOff + 4, machine);
  writeU16(b, peOff + 6, 1); // NumberOfSections
  writeU16(b, peOff + 20, optSize);
  writeU16(b, peOff + 24, 0x20b); // PE32+ optional header

  const sectionOff = sectionTableOff;
  writeU32(b, sectionOff + 8, 0x400); // VirtualSize
  writeU32(b, sectionOff + 12, debugRva); // VirtualAddress
  writeU32(b, sectionOff + 16, 0x200); // SizeOfRawData
  writeU32(b, sectionOff + 20, rawPtr); // PointerToRawData

  if (debug) {
    const debugDirField = peOff + 24 + 112 + 48; // optional header + data dir [6]
    writeU32(b, debugDirField, debugRva);
    writeU32(b, debugDirField + 4, debugSize);
    writeU32(b, rawPtr + 12, 2); // IMAGE_DEBUG_TYPE_CODEVIEW
    writeU32(b, rawPtr + 16, 4 + 16 + 4 + debug.name.length + 1);
    writeU32(b, rawPtr + 20, debugRva + debugSize);
    writeU32(b, rawPtr + 24, rsdsOff);

    writeAscii(b, rsdsOff, "RSDS");
    const g = rsdsOff + 4;
    writeU32(b, g, debug.data1);
    writeU16(b, g + 4, debug.data2);
    writeU16(b, g + 6, debug.data3);
    for (let i = 0; i < 8; i++) b[g + 8 + i] = debug.data4[i] ?? 0;
    writeU32(b, g + 16, debug.age);
    writeAscii(b, g + 20, debug.name);
    b[g + 20 + debug.name.length] = 0;
  }

  return b;
}

const MSF_SIGNATURE = "Microsoft C/C++ MSF 7.00\r\n\u001aDS\u0000\u0000\u0000";

function msfBytes(): Uint8Array {
  const b = new Uint8Array(0x200);
  writeAscii(b, 0, MSF_SIGNATURE);
  return b;
}

const PDB_IDENTITY: PdbIdentity = {
  guid: "11223344-5566-7788-99aa-bbccddeeff00",
  age: 7,
  machine: 0x8664,
  declaredTypes: 42,
};

describe("identifyBytes", () => {
  it("reports the machine of a minimal x86 PE", () => {
    const id = identifyBytes(
      syntheticPe(0x014c),
      vi.fn(() => {
        throw new Error("not a pdb");
      }),
    );
    expect(id.kind).toBe("pe");
    if (id.kind === "pe") {
      expect(id.machine).toBe(0x014c);
      expect(id.pdbName).toBeNull();
      expect(id.guid).toBeNull();
      expect(id.age).toBeNull();
    }
  });

  it("reports the machine of an x64 PE", () => {
    const id = identifyBytes(
      syntheticPe(0x8664),
      vi.fn(() => {
        throw new Error("not a pdb");
      }),
    );
    expect(id.kind).toBe("pe");
    if (id.kind === "pe") expect(id.machine).toBe(0x8664);
  });

  it("extracts the RSDS debug entry from a PE", () => {
    const pe = syntheticPe(0x8664, {
      data1: 0x11223344,
      data2: 0x5566,
      data3: 0x7788,
      data4: [0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x00],
      age: 7,
      name: "ntkrnlmp.pdb",
    });
    const id = identifyBytes(
      pe,
      vi.fn(() => {
        throw new Error("not a pdb");
      }),
    );
    expect(id).toEqual({
      kind: "pe",
      machine: 0x8664,
      pdbName: "ntkrnlmp.pdb",
      guid: "11223344-5566-7788-99aa-bbccddeeff00",
      age: 7,
    });
  });

  it("reports a PDB and passes through the identity from pdbIdentify", () => {
    const bytes = msfBytes();
    const pdbIdentify = vi.fn((_bytes: Uint8Array): PdbIdentity => PDB_IDENTITY);
    const id = identifyBytes(bytes, pdbIdentify);
    expect(id).toEqual({
      kind: "pdb",
      guid: PDB_IDENTITY.guid,
      age: PDB_IDENTITY.age,
      machine: PDB_IDENTITY.machine,
      declaredTypes: PDB_IDENTITY.declaredTypes,
    });
    expect(pdbIdentify).toHaveBeenCalledWith(bytes);
  });

  it("reports unknown for random bytes", () => {
    const id = identifyBytes(
      new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]),
      vi.fn(() => {
        throw new Error("not a pdb");
      }),
    );
    expect(id).toEqual({ kind: "unknown" });
  });

  it("reports unknown for a truncated MZ without a PE signature", () => {
    const b = new Uint8Array(0x40);
    b[0] = 0x4d;
    b[1] = 0x5a;
    writeU32(b, 0x3c, 0x40);
    const id = identifyBytes(
      b,
      vi.fn(() => {
        throw new Error("not a pdb");
      }),
    );
    expect(id).toEqual({ kind: "unknown" });
  });
});
