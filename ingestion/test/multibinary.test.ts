import { describe, it, expect } from "vitest";
import { resolveBinary, MACHINE_TYPE, type RawEntry } from "../src/discovery/multibinary.js";

/**
 * Driver resolution is per-architecture: the arm64 dataset arrives from a
 * separate winbindex host whose entries carry machineType 43620, and at
 * least one win32k entry has NO fileInfo at all (observed in the live
 * dataset) — both dimensions must filter, never crash. The result only
 * reports files the OS-build mapping references, so the corpus includes
 * the fixture file's own version.
 */
function entry(machineType: number | undefined, version: string): RawEntry {
  return {
    fileInfo: machineType == null
      ? undefined
      : { machineType, timestamp: 1234, virtualSize: 65536, version },
    windowsVersions: {
      "1809": {
        BASE: {},
      },
    },
  } as unknown as RawEntry;
}

const CORPUS = ["10.0.16299.15", "10.0.17134.1", "10.0.17763.1", "10.0.17763.2"];

describe("resolveBinary per-arch driver resolution", () => {
  it("x64 keeps only machineType 34404 entries", () => {
    const raw = {
      a: entry(MACHINE_TYPE.x64, "10.0.17763.1"),
      b: entry(MACHINE_TYPE.arm64, "10.0.17763.2"),
    };
    const r = resolveBinary("netio.sys", raw, CORPUS, "x64");
    expect(r.files.map((f) => f.fileVersion)).toEqual(["10.0.17763.1"]);
  });

  it("arm64 keeps only machineType 43620 entries", () => {
    const raw = {
      a: entry(MACHINE_TYPE.x64, "10.0.17763.1"),
      b: entry(MACHINE_TYPE.arm64, "10.0.17763.2"),
    };
    const r = resolveBinary("netio.sys", raw, CORPUS, "arm64");
    expect(r.files.map((f) => f.fileVersion)).toEqual(["10.0.17763.2"]);
  });

  it("an entry without fileInfo is skipped, not a crash (win32k arm64)", () => {
    const raw = {
      a: entry(undefined, undefined as unknown as string),
      b: entry(MACHINE_TYPE.arm64, "10.0.17763.2"),
    };
    const r = resolveBinary("win32k.sys", raw, CORPUS, "arm64");
    expect(r.files.map((f) => f.fileVersion)).toEqual(["10.0.17763.2"]);
  });
});
