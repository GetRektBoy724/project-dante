import { describe, expect, it } from "vitest";
import { generateSymbolRvaPseudocode, symbolRvaFnName } from "../src/diff/SymbolRvaPseudocode.js";
import { resolveRvaLookup } from "../src/rva-index.js";
import type { SymbolHistory as History } from "../src/schema/rva-index.js";

const BUILDS = ["10.0.26100.1000", "10.0.26100.2000", "10.0.26100.3000", "10.0.28000.100", "10.0.28000.200"];
const LINES = [
  { build: 26100, maxUbr: 3000 },
  { build: 28000, maxUbr: 200 },
];

function history(): History {
  return {
    n: "TestSym",
    g: "gen-1",
    r: [
      { from: "10.0.26100.1000", to: "10.0.26100.1000", rva: 0x1000, section: 5 },
      { from: "10.0.26100.3000", to: "10.0.26100.3000", rva: 0x2000, section: 5 },
      { from: "10.0.28000.100", to: "10.0.28000.200", rva: 0x3000, section: 5 },
    ],
    p: [
      { from: "10.0.26100.1000", to: "10.0.26100.1000" },
      { from: "10.0.26100.3000", to: "10.0.26100.3000" },
      { from: "10.0.28000.100", to: "10.0.28000.200" },
    ],
  };
}

const OPTS = {
  binary: "ntoskrnl.exe",
  arch: "x64",
  lines: LINES,
  coverage: { builds: 5, first: "10.0.26100.1000", last: "10.0.28000.200" },
  format: 1,
};

const GOLDEN = `// TestSym — RVA across Windows kernel builds (ntoskrnl.exe, x64)
// Project Dante — /rva-fn?symbol=TestSym
// corpus: 5 builds, 10.0.26100.1000 -> 10.0.28000.200 · index format 1 · gen-1
// Semantics: the newest OBSERVED build at or before yours, within the
// same build line. Unobserved UBRs interpolate; absence windows and
// unknown builds return DANTE_RVA_UNKNOWN, never a stale RVA.
//   buildNumber: the KERNEL's version, not the OS version. Query the
//   running kernel image's version resource (ntoskrnl.exe)
//   — kernel mode: read it from the PsLoadedModuleList entry;
//   user mode: GetFileVersionInfo on \\SystemRoot\\system32\\ntoskrnl.exe.
//   DO NOT use RtlGetVersion: on enablement releases (25H2/26H2)
//   it reports the OS line (e.g. 26300) while the kernel file is
//   still on the base line (26100) — the lookup would miss.
//   ubr: the kernel version's fourth component (same value as the
//   UBR registry key on the same machine; 0 when unobtainable):
//   ubr=0 answers the line floor
#define DANTE_RVA_UNKNOWN ((size_t)-1)

size_t TestSym_rva_x64(uint32_t buildNumber, uint32_t ubr) {

    if (buildNumber == 28000 && ubr >= 100) return 0x3000;
    if (buildNumber == 28000) return 0x3000; // line floor

    if (buildNumber == 26100 && ubr > 1000 && ubr < 3000) return DANTE_RVA_UNKNOWN; // absent in this window
    if (buildNumber == 26100 && ubr >= 3000) return 0x2000;
    if (buildNumber == 26100 && ubr >= 1000) return 0x1000;
    if (buildNumber == 26100) return 0x1000; // line floor

    return DANTE_RVA_UNKNOWN; // build not in this corpus
}
`;

describe("generateSymbolRvaPseudocode", () => {
  it("emits the exact golden for the fixture", () => {
    expect(generateSymbolRvaPseudocode(history(), OPTS)).toBe(GOLDEN);
  });

  it("is byte-deterministic", () => {
    expect(generateSymbolRvaPseudocode(history(), OPTS)).toBe(generateSymbolRvaPseudocode(history(), OPTS));
  });

  it("guards a symbol absent through a line's observed end", () => {
    const h: History = {
      n: "Gone",
      g: "g",
      r: [{ from: "10.0.19041.1", to: "10.0.19041.2000", rva: 0x40, section: 5 }],
      p: [{ from: "10.0.19041.1", to: "10.0.19041.2000" }],
    };
    const out = generateSymbolRvaPseudocode(h, {
      ...OPTS,
      lines: [{ build: 19041, maxUbr: 3999 }],
    });
    expect(out).toContain("if (buildNumber == 19041 && ubr > 2000) return DANTE_RVA_UNKNOWN; // absent through this line's observed end");
    // ubr=0 still answers the line floor: the trailing guard starts above it
    expect(out).toContain("if (buildNumber == 19041) return 0x40; // line floor");
  });

  it("emits no trailing guard when present through the line's end", () => {
    const out = generateSymbolRvaPseudocode(history(), OPTS);
    expect(out).not.toContain("absent through this line's observed end");
  });

  it("returns RVA 0 as a real value, never as the sentinel", () => {
    const h: History = {
      n: "__guard_fids_table",
      g: "g",
      r: [{ from: "10.0.10240.16384", to: "10.0.10240.16384", rva: 0, section: 2 }],
      p: [{ from: "10.0.10240.16384", to: "10.0.10240.16384" }],
    };
    const out = generateSymbolRvaPseudocode(h, {
      ...OPTS,
      lines: [{ build: 10240, maxUbr: 16384 }],
    });
    expect(out).toContain("return 0x0;");
    expect(symbolRvaFnName("__guard_fids_table", "x64")).toBe("guard_fids_table_rva_x64");
  });

  it("splits a run that spans release lines into per-line segments", () => {
    // the real corpus case: __guard_fids_table holds RVA 0 from 10240.16384
    // straight through 14393.9685 — one value run across two lines
    const h: History = {
      n: "Cross",
      g: "g",
      r: [{ from: "10.0.10240.16384", to: "10.0.14393.9685", rva: 0, section: 23 }],
      p: [{ from: "10.0.10240.16384", to: "10.0.14393.9685" }],
    };
    const out = generateSymbolRvaPseudocode(h, {
      ...OPTS,
      lines: [
        { build: 10240, maxUbr: 16384 },
        { build: 14393, maxUbr: 9685 },
      ],
    });
    expect(out).toContain("if (buildNumber == 10240 && ubr >= 16384) return 0x0;");
    expect(out).toContain("if (buildNumber == 14393 && ubr >= 0) return 0x0;");
    // present through both lines' observed ends: no absence guards
    expect(out).not.toContain("absent");
  });

  it("does not call unobserved UBRs between adjacent builds absent", () => {
    // the real PsActiveProcessHead shape: present in every observed build,
    // but per-build RVA churn leaves single-build runs with UBR gaps between
    // them. Those gaps are unobserved, not absent — at-or-before interpolates
    const h: History = {
      n: "Dense",
      g: "g",
      r: [
        { from: "10.0.28000.1575", to: "10.0.28000.1575", rva: 0xa, section: 6 },
        { from: "10.0.28000.1643", to: "10.0.28000.1643", rva: 0xb, section: 6 },
      ],
      p: [{ from: "10.0.28000.1575", to: "10.0.28000.1643" }],
    };
    const out = generateSymbolRvaPseudocode(h, {
      ...OPTS,
      lines: [{ build: 28000, maxUbr: 1643 }],
    });
    expect(out).toContain("if (buildNumber == 28000 && ubr >= 1643) return 0xb;");
    expect(out).toContain("if (buildNumber == 28000 && ubr >= 1575) return 0xa;");
    expect(out).not.toContain("absent in this window");
    expect(out).not.toContain("absent through this line");
  });

  it("answers ubr=0 from the line's own floor, never the previous line", () => {
    const out = generateSymbolRvaPseudocode(history(), OPTS);
    const floor = out.indexOf("if (buildNumber == 26100) return 0x1000; // line floor");
    const newer = out.indexOf("if (buildNumber == 28000 && ubr >= 100) return 0x3000;");
    expect(floor).toBeGreaterThan(-1);
    expect(newer).toBeGreaterThan(-1);
    // every run condition is line-clamped: no bare `ubr >=` without buildNumber
    for (const m of out.matchAll(/if \(([^)]*ubr[^)]*)\) return/gm)) {
      expect(m[1]).toContain("buildNumber == ");
    }
  });
});

describe("resolveRvaLookup", () => {
  it("answers observed builds exactly", () => {
    expect(resolveRvaLookup(history(), BUILDS, 26100, 1000)).toEqual({
      rva: 0x1000, observed: true, resolvedFrom: "10.0.26100.1000",
    });
    expect(resolveRvaLookup(history(), BUILDS, 26100, 2000)).toEqual({
      rva: null, absent: true, detail: "absent in 10.0.26100.2000",
    });
  });

  it("interpolates only when the bounding observed builds agree", () => {
    expect(resolveRvaLookup(history(), BUILDS, 28000, 150)).toEqual({
      rva: 0x3000, interpolated: true, resolvedFrom: "10.0.28000.100",
    });
    const change = resolveRvaLookup(history(), BUILDS, 26100, 2500);
    expect(change.rva).toBeNull();
    expect(change.detail).toContain("presence changes between");
  });

  it("reports an RVA change between bounds instead of guessing", () => {
    const detail = resolveRvaLookup(history(), BUILDS, 26100, 1500).detail!;
    expect(detail).toContain("presence changes between 10.0.26100.1000 and 10.0.26100.2000");
  });

  it("answers at-or-before for a UBR beyond the line's newest observed", () => {
    expect(resolveRvaLookup(history(), BUILDS, 26100, 3500)).toEqual({
      rva: 0x2000, interpolated: true, resolvedFrom: "10.0.26100.3000",
    });
  });

  it("blesses ubr=0 with the line floor", () => {
    const floor = resolveRvaLookup(history(), BUILDS, 26100, 0);
    expect(floor.rva).toBe(0x1000);
    expect(floor.interpolated).toBe(true);
    expect(floor.detail).toContain("earliest observed build");
  });

  it("refuses builds outside the corpus", () => {
    const out = resolveRvaLookup(history(), BUILDS, 9600, 100);
    expect(out.rva).toBeNull();
    expect(out.detail).toContain("outside the observed corpus");
  });
});
