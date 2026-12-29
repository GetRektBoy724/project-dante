import { describe, it, expect } from "vitest";
import { parseRoute, diffHash, orderPair } from "../src/router.js";

/**
 * The regression these guard: parseHash used to split the hash on "/" before
 * removing the query string, so "#/diff?from=…" produced a first segment of
 * "diff?from=…" and fell through to the home page. Clicking "diff" on a type
 * page therefore went back to the build list.
 */

const BUILDS = ["10.0.28000.3614", "10.0.28000.3501", "10.0.28000.3365"];
const NEWEST = BUILDS[0]!;

describe("release routes", () => {
  it("routes #/releases", () => {
    expect(parseRoute("#/releases", "10.0.1.1")).toEqual({ view: "releases", query: new URLSearchParams() });
  });

  it("carries the release filter on the builds route", () => {
    const r = parseRoute("#/builds?family=Windows%2010&release=1607", "10.0.1.1");
    expect(r.view).toBe("builds");
    if (r.view !== "builds") throw new Error("unreachable");
    expect(r.query.get("family")).toBe("Windows 10");
    expect(r.query.get("release")).toBe("1607");
  });
});

describe("routing: query strings do not break the path", () => {
  it("routes a diff hash that carries a query", () => {
    const route = parseRoute("#/diff?from=a&to=b&mode=types&specs=_EPROCESS", NEWEST);
    expect(route.view).toBe("diff");
    if (route.view !== "diff") return;
    expect(route.query.get("from")).toBe("a");
    expect(route.query.get("specs")).toBe("_EPROCESS");
  });

  it("routes a symbol hash that carries a query", () => {
    const route = parseRoute("#/symbols/10.0.28000.3614?q=KiServiceTable", NEWEST);
    expect(route.view).toBe("symbols");
    if (route.view !== "symbols") return;
    // the version must not absorb the query string
    expect(route.version).toBe("10.0.28000.3614");
    expect(route.query.get("q")).toBe("KiServiceTable");
  });

  it("keeps every query-free route intact", () => {
    expect(parseRoute("#/", NEWEST).view).toBe("builds");
    expect(parseRoute("#/diff", NEWEST).view).toBe("diff");
    expect(parseRoute("#/docs", NEWEST).view).toBe("docs");
    expect(parseRoute("#/build/10.0.28000.3614", NEWEST)).toMatchObject({
      view: "build",
      version: "10.0.28000.3614",
    });
    expect(parseRoute("#/type/_EPROCESS/10.0.28000.3614", NEWEST)).toMatchObject({
      view: "type",
      name: "_EPROCESS",
      version: "10.0.28000.3614",
    });
    expect(parseRoute("#/symbols/10.0.28000.3501", NEWEST)).toMatchObject({
      view: "symbols",
      version: "10.0.28000.3501",
    });
  });

  it("falls back to the newest build when a version is omitted", () => {
    expect(parseRoute("#/type/_EPROCESS", NEWEST)).toMatchObject({
      view: "type",
      version: NEWEST,
    });
  });

  it("carries the section key on the docs route", () => {
    const route = parseRoute("#/docs?to=api", NEWEST);
    expect(route.view).toBe("docs");
    if (route.view !== "docs") return;
    expect(route.query.get("to")).toBe("api");
  });

  it("treats an empty hash as the build list", () => {
    expect(parseRoute("", NEWEST).view).toBe("builds");
    expect(parseRoute("#", NEWEST).view).toBe("builds");
  });

  it("keeps the legacy ?type= link working for already-shared URLs", () => {
    const route = parseRoute("#/diff?from=a&to=b&type=_EPROCESS", NEWEST);
    expect(route.view).toBe("diff");
    if (route.view !== "diff") return;
    expect(route.query.get("type")).toBe("_EPROCESS");
  });
});

describe("diffHash", () => {
  it("round-trips through parseRoute", () => {
    const hash = diffHash({
      from: "10.0.28000.3501",
      to: "10.0.28000.3614",
      mode: "fields",
      specs: "_EPROCESS.Pcb.DirectoryTableBase",
      rva: true,
    });
    const route = parseRoute(hash, NEWEST);
    expect(route.view).toBe("diff");
    if (route.view !== "diff") return;
    expect(route.query.get("from")).toBe("10.0.28000.3501");
    expect(route.query.get("to")).toBe("10.0.28000.3614");
    expect(route.query.get("mode")).toBe("fields");
    expect(route.query.get("specs")).toBe("_EPROCESS.Pcb.DirectoryTableBase");
    expect(route.query.get("rva")).toBe("1");
  });

  it("omits rva when it is off", () => {
    const hash = diffHash({ from: "a", to: "b", mode: "types", specs: "X", rva: false });
    expect(hash).not.toContain("rva");
  });

  it("carries a non-default binary through the shareable hash", () => {
    const hash = diffHash({ from: "a", to: "b", mode: "symbols", specs: "X", rva: false, binary: "win32k.sys" });
    expect(hash).toContain("binary=win32k.sys");
    const route = parseRoute(hash, NEWEST);
    if (route.view !== "diff") throw new Error("not a diff route");
    expect(route.query.get("binary")).toBe("win32k.sys");
  });

  it("omits the kernel binary (it is the default)", () => {
    const hash = diffHash({ from: "a", to: "b", mode: "types", specs: "X", rva: false, binary: "ntoskrnl.exe" });
    expect(hash).not.toContain("binary");
  });
});

describe("orderPair", () => {
  it("always returns oldest -> newest (deltas are to - from)", () => {
    expect(orderPair("10.0.28000.3501", "10.0.28000.3614", BUILDS)).toEqual([
      "10.0.28000.3501",
      "10.0.28000.3614",
    ]);
    expect(orderPair("10.0.28000.3614", "10.0.28000.3501", BUILDS)).toEqual([
      "10.0.28000.3501",
      "10.0.28000.3614",
    ]);
  });

  it("leaves an unknown build where it was given", () => {
    expect(orderPair("9.9.9.9", "10.0.28000.3614", BUILDS)).toEqual([
      "9.9.9.9",
      "10.0.28000.3614",
    ]);
  });
});

describe("symbol routes", () => {
  it("routes #/symbol/:name and decodes it", () => {
    expect(parseRoute("#/symbol/PsActiveProcessHead", NEWEST)).toEqual({
      view: "symbol",
      name: "PsActiveProcessHead",
      query: new URLSearchParams(),
    });
  });

  it("decodes MSVC-mangled names from the hash", () => {
    // ??_7type_info@@6B@ — the hash carries the encoded form, the route
    // carries the raw name
    const route = parseRoute("#/symbol/%3F%3F_7type_info%40%406B%40", NEWEST);
    expect(route).toMatchObject({ view: "symbol", name: "??_7type_info@@6B@" });
  });

  it("falls back to the build list for a bare #/symbol", () => {
    expect(parseRoute("#/symbol", NEWEST).view).toBe("builds");
  });
});

describe("inspect route", () => {
  it("routes /inspect with its query preserved", () => {
    expect(parseRoute("/inspect?src=msdl&name=x.pdb&guid=G&age=2", "x")).toEqual({
      view: "inspect",
      query: new URLSearchParams({ src: "msdl", name: "x.pdb", guid: "G", age: "2" }),
    });
  });

  it("routes a bare /inspect", () => {
    expect(parseRoute("/inspect", "x")).toEqual({
      view: "inspect",
      query: new URLSearchParams(),
    });
  });
});
