import { describe, it, expect } from "vitest";
import { parseRoute } from "../src/router.js";
import { corpusLink, reproLink, exportEnvelope } from "../src/inspect/share.js";
import type { FetchSource } from "../src/inspect/msdl.js";
import type { CorpusMatch, IndexBuild } from "../src/inspect/match.js";
import type { WasmEnvelope } from "@dante/ingestion/pure";

const GUID = "72c69e72-6c64-8bc1-8257-af38fa78a2f2";

function build(overrides: Partial<IndexBuild> = {}): IndexBuild {
  return {
    buildnumber: "10.0.28000.3614",
    arch: "x64",
    binary: "ntoskrnl.exe",
    family: "Windows 11",
    osname: "24H2",
    buildHash: "h",
    timestamp: 0,
    file: "f",
    pdbGuid: GUID,
    pdbAge: 6,
    ...overrides,
  };
}

function emptyMatch(): CorpusMatch {
  return { exact: null, guidOnly: [] };
}

function pdbSource(overrides: Partial<FetchSource> = {}): FetchSource {
  return {
    kind: "pdb",
    pdbName: "ntkrnlmp.pdb",
    identification: { kind: "pdb", guid: GUID, age: 6, machine: 0x8664, declaredTypes: 10 },
    ...overrides,
  };
}

function envelope(): WasmEnvelope {
  return {
    schemaVersion: 1,
    pdbGuid: GUID,
    pdbAge: 6,
    declaredTypeCount: 0,
    records: [],
    publics: [{ name: "_X", rva: 16, section: 1, isFunction: true }],
  };
}

describe("corpusLink", () => {
  it("links an x64 ntoskrnl build to its build page", () => {
    expect(corpusLink({ binary: "ntoskrnl.exe", arch: "x64", buildnumber: "10.0.28000.3614" })).toBe(
      "/build/10.0.28000.3614",
    );
  });

  it("carries arch=arm64 for an arm64 build", () => {
    expect(corpusLink({ binary: "ntoskrnl.exe", arch: "arm64", buildnumber: "10.0.28000.3614" })).toBe(
      "/build/10.0.28000.3614?arch=arm64",
    );
  });

  it("carries a non-default binary", () => {
    expect(corpusLink({ binary: "win32k.sys", arch: "x64", buildnumber: "10.0.28000.3614" })).toBe(
      "/build/10.0.28000.3614?binary=win32k.sys",
    );
  });
});

describe("reproLink", () => {
  it("round-trips through parseRoute with every field intact", () => {
    const link = reproLink(pdbSource(), emptyMatch());
    expect(link).not.toBeNull();
    const route = parseRoute(link!, "10.0.0.0");
    expect(route.view).toBe("inspect");
    if (route.view !== "inspect") throw new Error("unreachable");
    expect(route.query.get("name")).toBe("ntkrnlmp.pdb");
    expect(route.query.get("guid")).toBe(GUID);
    expect(route.query.get("age")).toBe("6");
    expect(route.query.get("arch")).toBe("x64");
    expect(route.query.get("src")).toBe("msdl");
  });

  it("returns null when the source names no PDB", () => {
    const source = pdbSource({ pdbName: null });
    expect(reproLink(source, emptyMatch())).toBeNull();
  });

  it("returns null when the identity could not be read", () => {
    const source = pdbSource({
      kind: "pe",
      identification: { kind: "pe", machine: 0x8664, pdbName: "ntkrnlmp.pdb", guid: null, age: null },
    });
    expect(reproLink(source, emptyMatch())).toBeNull();
    expect(reproLink({ kind: "pe", pdbName: "ntkrnlmp.pdb", identification: { kind: "unknown" } }, emptyMatch())).toBeNull();
  });

  it("carries only the PDB name, GUID, age and arch — never a local path or bytes", () => {
    const source = pdbSource({ pdbName: "ntkrnlmp.pdb" });
    const link = reproLink(source, emptyMatch());
    expect(link).not.toBeNull();
    const qAt = link!.indexOf("?");
    expect(qAt).toBeGreaterThan(0);
    expect(link!.slice(0, qAt)).toBe("/inspect");
    const params = new URLSearchParams(link!.slice(qAt + 1));
    expect([...params.keys()].sort()).toEqual(["age", "arch", "guid", "name", "src"]);
    expect(link).not.toMatch(/[\\/]:|\\\\|bytes|path=/i);
  });

  it("uses the matched corpus build's arch when the identity's machine has no corpus arch", () => {
    const source = pdbSource({
      kind: "pdb",
      identification: { kind: "pdb", guid: GUID, age: 6, machine: 0x14c, declaredTypes: 1 },
    });
    expect(reproLink(source, emptyMatch())).not.toContain("arch=");
    const link = reproLink(source, { exact: build({ arch: "arm64" }), guidOnly: [] });
    expect(link).toContain("arch=arm64");
  });
});

describe("exportEnvelope", () => {
  it("wraps the envelope with its local-analysis origin as parseable JSON", async () => {
    const env = envelope();
    const blob = exportEnvelope(env, { guid: GUID, age: 6 });
    expect(blob).toBeInstanceOf(Blob);
    const parsed = JSON.parse(await blob.text()) as {
      origin: string;
      pdbGuid: string;
      pdbAge: number;
      envelope: WasmEnvelope;
    };
    expect(parsed.origin).toBe("local-inspect");
    expect(parsed.pdbGuid).toBe(GUID);
    expect(parsed.pdbAge).toBe(6);
    expect(parsed.envelope).toEqual(env);
  });
});
