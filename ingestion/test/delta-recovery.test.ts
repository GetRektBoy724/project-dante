import { describe, it, expect } from "vitest";
import { candidateImageSizes, recoverFileVersion } from "../src/discovery/delta-recovery.js";

/**
 * Recovery for MSU-indexed winbindex entries — files indexed from Windows
 * Update packages carry no PE-derived version or SizeOfImage. The values
 * come from the KB assembly manifest and the delta compression header.
 */

describe("recoverFileVersion", () => {
  it("recovers the file's own version from the assembly manifest", () => {
    const entry = {
      windowsVersions: {
        "11-26H1": {
          KB5132265: {
            updateInfo: { releaseVersion: "28000.3620 (WinBuild.160101.0800)" },
            assemblies: {
              "amd64_microsoft-windows-win32k_...": {
                assemblyIdentity: {
                  version: "10.0.28000.3620",
                  processorArchitecture: "amd64",
                },
              },
            },
          },
        },
      },
    };
    // a driver's file version can differ from the OS build — the assembly
    // manifest is authoritative, releaseVersion is only the fallback
    expect(recoverFileVersion(entry)).toBe("10.0.28000.3620");
  });

  it("prefers the assembly version over the OS build when they differ", () => {
    const entry = {
      windowsVersions: {
        "11-24H2": {
          KB123: {
            updateInfo: { releaseVersion: "10.0.26100.2033" },
            assemblies: {
              a: { assemblyIdentity: { version: "10.0.26100.1150" } },
            },
          },
        },
      },
    };
    expect(recoverFileVersion(entry)).toBe("10.0.26100.1150");
  });

  it("falls back to the release version when no assembly record exists", () => {
    const entry = {
      windowsVersions: {
        "11-24H2": {
          KB999: { updateInfo: { releaseVersion: "10.0.26100.863 (test)" } },
        },
      },
    };
    expect(recoverFileVersion(entry)).toBe("10.0.26100.863");
  });

  it("returns null for entries with no usable KB records", () => {
    expect(recoverFileVersion({})).toBeNull();
    expect(
      recoverFileVersion({ windowsVersions: { line: { KB1: { updateInfo: {} } } } }),
    ).toBeNull();
  });
});

describe("candidateImageSizes", () => {
  // the live-verified case: win32k 10.0.28000.3620 (KB5132265). The raw
  // delta fields are VA=782336 (0xBF000), rawPtr=770048 (0xBC200),
  // size=826792 (0xCA2E8); the true SizeOfImage 0xC8000 answered 302 on
  // msdl and the file's own header confirmed it.
  it("generates the page-aligned candidate ladder (verified against msdl)", () => {
    const candidates = candidateImageSizes({
      size: 826792,
      lastSectionVirtualAddress: 782336,
      lastSectionPointerToRawData: 770048,
    })!;
    expect(candidates).toHaveLength(14);
    expect(candidates[0]).toBe(0xcd000);
    expect(candidates.at(-1)).toBe(0xc0000);
    // descending, every step one page
    for (let i = 1; i < candidates.length; i++) {
      expect(candidates[i - 1]! - candidates[i]).toBe(0x1000);
    }
    // the candidate that answered on msdl is in the set
    expect(candidates).toContain(0xc8000);
  });

  it("returns null when the delta fields are absent or inconsistent", () => {
    expect(candidateImageSizes({})).toBeNull();
    expect(candidateImageSizes({ size: 100, lastSectionVirtualAddress: undefined, lastSectionPointerToRawData: 50 })).toBeNull();
    // size smaller than the raw pointer is nonsense
    expect(candidateImageSizes({ size: 10, lastSectionVirtualAddress: 0x1000, lastSectionPointerToRawData: 0x2000 })).toBeNull();
  });
});
