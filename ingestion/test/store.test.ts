import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { BundleStore, AppendOnlyError } from "../src/storage/store.js";
import { buildDumpDocument } from "../src/storage/dump.js";
import { familyOf } from "../src/storage/dump.js";
import type { PdbEnvelope } from "@dante/shared";

const GUID = "12345678-1234-1234-1234-123456789abc";

function envelope(pdbGuid: string, memberOffset = 8): PdbEnvelope {
  return {
    schemaVersion: 1,
    pdbGuid,
    pdbAge: 1,
    declaredTypeCount: 3,
    records: [
      { typeIndex: 4100, kind: "fieldlist", name: null, data: [
        { name: "A", typeIndex: 74, offset: 0, ordinal: 0 },
        { name: "B", typeIndex: 74, offset: memberOffset, ordinal: 1 },
      ] },
      { typeIndex: 4101, kind: "struct", name: "_S", forwardDecl: false, sizeof: 16, fields: 4100, data: [] },
      { typeIndex: 74, kind: "base", name: "unsigned long", sizeof: 4, data: [] },
    ],
    publics: [{ name: "KiX", rva: 0x100, section: 8, isFunction: true }],
  } as unknown as PdbEnvelope;
}

function doc(buildnumber: string, guid = GUID, memberOffset = 8, binary = "ntoskrnl.exe") {
  return buildDumpDocument(envelope(guid, memberOffset), {
    binary, family: "Windows 11", osname: "24H2", buildnumber, arch: "x64", timestamp: 1719000000,
  });
}

describe("familyOf", () => {
  it("classifies known build ranges", () => {
    expect(familyOf("10.0.26100.1742")).toMatchObject({ family: "Windows 11", osname: "24H2" });
    expect(familyOf("10.0.22621.1")).toMatchObject({ osname: "23H2" });
    expect(familyOf("10.0.19041.1")).toMatchObject({ family: "Windows 10", osname: "20H1" });
    expect(familyOf("10.0.28000.3614")).toMatchObject({ osname: "26H1" });
  });
});

describe("buildDumpDocument", () => {
  it("carries provenance, rendered C, symbols, and a stable buildHash", () => {
    const d = doc("10.0.26100.1");
    expect(d.pdbGuid).toBe(GUID);
    expect(d.format).toBe(1);
    expect(d.types[0]!.cSource).toContain("struct _S");
    expect(d.symbols).toEqual([{ name: "KiX", rva: 0x100, section: 8, isFunction: true }]);
    const d2 = doc("10.0.26100.1");
    expect(d.buildHash).toBe(d2.buildHash);
  });

  it("hash differs when content differs (member moved)", () => {
    const a = doc("10.0.26100.1", GUID, 8);
    const b = doc("10.0.26100.1", GUID, 16);
    expect(a.buildHash).not.toBe(b.buildHash);
  });

  it("hash differs when GUID differs (same layout)", () => {
    const a = doc("10.0.26100.1", GUID);
    const b = doc("10.0.26100.1", "87654321-4321-4321-4321-cba987654321");
    expect(a.buildHash).not.toBe(b.buildHash);
  });
});

describe("BundleStore (append-only)", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "dante-store-"));

  it("publishes, indexes with the per-binary type reverse index, and round-trips", () => {
    const d = dir();
    const store = new BundleStore(d);
    const { action } = store.publish(doc("10.0.26100.1"));
    expect(action).toBe("published");

    const idx = store.list()!;
    expect(idx.builds).toHaveLength(1);
    expect(idx.builds[0]!.buildnumber).toBe("10.0.26100.1");
    expect(idx.builds[0]!.binary).toBe("ntoskrnl.exe");
    expect(idx.types["_S"]).toEqual({ "ntoskrnl.exe": ["10.0.26100.1"] });

    const read = store.read("ntoskrnl.exe", "x64", "10.0.26100.1");
    expect(read.buildHash).toBe(idx.builds[0]!.buildHash);
    expect(read.types[0]!.name).toBe("_S");
    rmSync(d, { recursive: true, force: true });
  });

  it("the same buildnumber for a DIFFERENT binary is a separate entry", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    const { action } = store.publish(doc("10.0.26100.1", GUID, 8, "hal.dll"));
    expect(action).toBe("published");
    const idx = store.list()!;
    expect(idx.builds).toHaveLength(2);
    // _S exists in both binaries — disambiguated per module
    expect(idx.types["_S"]).toEqual({
      "hal.dll": ["10.0.26100.1"],
      "ntoskrnl.exe": ["10.0.26100.1"],
    });
    rmSync(d, { recursive: true, force: true });
  });

  it("equal buildHash republish is an idempotent skip", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    const { action } = store.publish(doc("10.0.26100.1"));
    expect(action).toBe("skipped");
    expect(store.list()!.builds).toHaveLength(1);
    rmSync(d, { recursive: true, force: true });
  });

  it("re-deriving the same binary replaces the bundle (renderer fix)", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    // same buildnumber AND same PDB provenance, different derived content
    const { action } = store.publish(doc("10.0.26100.1", GUID, 16));
    expect(action).toBe("republished");
    expect(store.list()!.builds).toHaveLength(1);
    expect(store.read("ntoskrnl.exe", "x64", "10.0.26100.1").types[0]!.sizeof).toBe(16);
    rmSync(d, { recursive: true, force: true });
  });

  it("rewriting an existing build from a DIFFERENT binary is a HARD ERROR", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    const otherPdb = "11111111-2222-3333-4444-555555555555";
    expect(() => store.publish(doc("10.0.26100.1", otherPdb, 16))).toThrow(AppendOnlyError);
    rmSync(d, { recursive: true, force: true });
  });

  it("bundle file without index entry refuses to overwrite (consistency guard)", () => {
    const d = dir();
    const store = new BundleStore(d);
    mkdirSync(join(d, "dumps", "ntoskrnl.exe", "x64"), { recursive: true });
    writeFileSync(join(d, "dumps", "ntoskrnl.exe", "x64", "10.0.26100.1.json.br"), "junk");
    expect(() => store.publish(doc("10.0.26100.1"))).toThrow(AppendOnlyError);
    rmSync(d, { recursive: true, force: true });
  });

  it("a second build appends and grows the reverse index", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    store.publish(doc("10.0.26100.2454", GUID, 16));
    const idx = store.list()!;
    expect(idx.builds).toHaveLength(2);
    expect(idx.builds[0]!.buildnumber).toBe("10.0.26100.2454"); // desc order
    expect(idx.types["_S"]).toEqual({ "ntoskrnl.exe": ["10.0.26100.1", "10.0.26100.2454"] });
    rmSync(d, { recursive: true, force: true });
  });

  it("bundles are brotli on disk", () => {
    const d = dir();
    const store = new BundleStore(d);
    store.publish(doc("10.0.26100.1"));
    const raw = readFileSync(store.buildPath("ntoskrnl.exe", "x64", "10.0.26100.1"));
    const decoded = JSON.parse(brotliDecompressSync(raw).toString("utf-8"));
    expect(decoded.buildnumber).toBe("10.0.26100.1");
    rmSync(d, { recursive: true, force: true });
  });
});
