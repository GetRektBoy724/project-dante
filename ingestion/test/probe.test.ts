import { describe, it, expect } from "vitest";
import { parsePdbDebugEntry } from "../src/probe/pe-debug-dir.js";
import {
  peUrl, pdbUrl, SymsrvClient, BudgetExceededError, ArtifactUnavailableError,
} from "../src/symsrv/symsrv.js";

/**
 * Builds a minimal in-memory PE with a section table and an RSDS debug
 * directory entry, to test the parser without any real binary.
 */
function buildPe(guidHex: string, age: number, pdbName: string): Uint8Array {
  const rsds = new Uint8Array(4 + 16 + 4 + pdbName.length + 1);
  const dv = new DataView(rsds.buffer);
  dv.setUint32(0, 0x53445352, true);
  // GUID in RSDS is stored little-endian for first 3 fields
  const hex = guidHex.replace(/-/g, "");
  for (let i = 0; i < 4; i++) rsds[4 + i] = parseInt(hex.slice(6 - 2 * i, 8 - 2 * i), 16);
  for (let i = 0; i < 2; i++) rsds[8 + i] = parseInt(hex.slice(10 - 2 * i, 12 - 2 * i), 16);
  for (let i = 0; i < 2; i++) rsds[10 + i] = parseInt(hex.slice(14 - 2 * i, 16 - 2 * i), 16);
  for (let i = 0; i < 8; i++) rsds[12 + i] = parseInt(hex.slice(16 + 2 * i, 18 + 2 * i), 16);
  dv.setUint32(20, age, true);
  for (let i = 0; i < pdbName.length; i++) rsds[24 + i] = pdbName.charCodeAt(i);

  // Layout: DOS header (0x40) | PE sig+file header (24) | opt header (240, PE32+)
  // | section table (40) | debug dir (28) | rsds data
  const optOff = 0x40;
  const secTableOff = optOff + 24 + 240;
  const debugDirOff = secTableOff + 40;
  const rsdsOff = debugDirOff + 28;
  const total = rsdsOff + rsds.length;
  const pe = new Uint8Array(total);
  const dvPe = new DataView(pe.buffer);

  pe[0x3c] = optOff;
  dvPe.setUint32(optOff, 0x00004550, true); // PE\0\0
  dvPe.setUint16(optOff + 4, 0x8664, true); // machine amd64
  dvPe.setUint16(optOff + 6, 1, true); // 1 section
  dvPe.setUint16(optOff + 20, 240, true); // SizeOfOptionalHeader (PE32+)
  dvPe.setUint16(optOff + 24, 0x20b, true); // PE32+ magic
  // DataDirectory[6] (debug): array starts at optOff+24+112; entry [6] is +48
  dvPe.setUint32(optOff + 24 + 112 + 48, debugDirOff, true); // RVA == file off (section VA == raw ptr)
  dvPe.setUint32(optOff + 24 + 116 + 48, 28, true);

  // Section header: name(8) VSize(4) VA(4) RawSize(4) RawPtr(4) ... 40 bytes
  const sec = secTableOff;
  for (let i = 0; i < 8; i++) pe[sec + i] = 0x2e; // "."
  dvPe.setUint32(sec + 8, total, true);      // VirtualSize
  dvPe.setUint32(sec + 12, 0, true);         // VirtualAddress == 0 → file offsets == RVAs
  dvPe.setUint32(sec + 16, total, true);     // SizeOfRawData
  dvPe.setUint32(sec + 20, 0, true);         // PointerToRawData == 0

  // Debug directory entry: Characteristics(4) TS(4) Ver(4) Type(4) Size(4) Addr(4) Ptr(4)
  const d = debugDirOff;
  dvPe.setUint32(d + 12, 2, true);           // IMAGE_DEBUG_TYPE_CODEVIEW
  dvPe.setUint32(d + 16, rsds.length, true);
  dvPe.setUint32(d + 20, rsdsOff, true);     // AddressOfRawData (RVA)
  dvPe.setUint32(d + 24, rsdsOff, true);     // PointerToRawData
  pe.set(rsds, rsdsOff);

  return pe;
}

const GUID = "1a2b3c4d-5e6f-4a5b-8c9d-0e1f2a3b4c5d";

describe("PE debug directory RSDS extraction", () => {
  it("extracts pdb name, GUID, and age from a synthetic PE", () => {
    const pe = buildPe(GUID, 2, "ntoskrnl.pdb");
    const entry = parsePebDebugEntry(pe);
    expect(entry.pdbName).toBe("ntoskrnl.pdb");
    expect(entry.guid).toBe(GUID);
    expect(entry.age).toBe(2);
  });
});

function parsePebDebugEntry(pe: Uint8Array) {
  return parsePdbDebugEntry(pe);
}

describe("symsrv URL construction", () => {
  it("builds the PE path from timestamp+imagesize (uppercase hex, no separators)", () => {
    expect(peUrl("ntoskrnl.exe", 0xee8e2f4f, 0xc7000)).toBe(
      "https://msdl.microsoft.com/download/symbols/ntoskrnl.exe/EE8E2F4Fc7000/ntoskrnl.exe",
    );
  });

  it("builds the PDB path from GUID (dashes stripped, uppercase) + age", () => {
    expect(pdbUrl("ntoskrnl.pdb", GUID, 2)).toBe(
      "https://msdl.microsoft.com/download/symbols/ntoskrnl.pdb/1A2B3C4D5E6F4A5B8C9D0E1F2A3B4C5D2/ntoskrnl.pdb",
    );
  });
});

describe("symsrv client budget", () => {
  it("throws once the byte budget is exceeded", async () => {
    const fetchFn = (async () =>
      new Response(new Uint8Array(100), { status: 200 })) as unknown as typeof fetch;
    const client = new SymsrvClient({ maxBytes: 50, maxMs: 10_000, maxAttempts: 1 }, fetchFn);
    await expect(client.get("https://x/y")).rejects.toThrow(BudgetExceededError);
  });

  it("backs off and retries on 5xx", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return calls === 1
        ? new Response("boom", { status: 503 })
        : new Response(new Uint8Array(4), { status: 200 });
    }) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const client = new SymsrvClient(
      { maxBytes: 1000, maxMs: 60_000, maxAttempts: 3 },
      fetchFn,
      (ms) => { sleeps.push(ms); return Promise.resolve(); },
    );
    const body = await client.get("https://x/y");
    expect(body.byteLength).toBe(4);
    expect(calls).toBe(2);
    expect(sleeps).toEqual([500]);
  });

  it("get() reports a 404 as ArtifactUnavailable, not an empty body", async () => {
    // the old behaviour returned zero bytes, which the PE parser reported as
    // "bad e_lfanew" and ingest counted as a pipeline failure
    const fetchFn = (async () =>
      new Response("", { status: 404 })) as unknown as typeof fetch;
    const client = new SymsrvClient({ maxBytes: 1000, maxMs: 60_000, maxAttempts: 1 }, fetchFn);
    const err = await client.get("https://x/y").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ArtifactUnavailableError);
    expect((err as ArtifactUnavailableError).status).toBe(404);
    expect((err as ArtifactUnavailableError).url).toBe("https://x/y");
  });

  it("get() still returns the body for a served artifact", async () => {
    const fetchFn = (async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as unknown as typeof fetch;
    const client = new SymsrvClient({ maxBytes: 1000, maxMs: 60_000, maxAttempts: 1 }, fetchFn);
    expect((await client.get("https://x/y")).byteLength).toBe(3);
  });

  it("does not retry plain 404", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response("x", { status: 404 });
    }) as unknown as typeof fetch;
    const client = new SymsrvClient({ maxBytes: 1000, maxMs: 60_000, maxAttempts: 3 }, fetchFn);
    const head = await client.head("https://x/y");
    expect(head.ok).toBe(false);
    expect(head.status).toBe(404);
    expect(calls).toBe(1);
  });
});
