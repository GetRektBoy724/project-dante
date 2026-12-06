import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker.js";
import { shardOf, symbolKeyFromDigest, type SymbolHistory } from "@dante/shared";

interface FakeEnv extends Env {
  r2Store: Map<string, Uint8Array>;
  r2Gets: { count: number };
}

const BUILDS = ["10.0.10240.16384", "10.0.26100.1000", "10.0.26100.2000", "10.0.26100.3000", "10.0.28000.100", "10.0.28000.200"];

function testHistory(): SymbolHistory {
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

function zeroHistory(): SymbolHistory {
  return {
    n: "ZeroSym",
    g: "gen-1",
    r: [{ from: "10.0.10240.16384", to: "10.0.10240.16384", rva: 0, section: 2 }],
    p: [{ from: "10.0.10240.16384", to: "10.0.10240.16384" }],
  };
}

const META = {
  format: 1,
  generation: "gen-1",
  binary: "ntoskrnl.exe",
  arch: "x64",
  builds: BUILDS.length,
  symbols: 2,
  runs: 4,
  stable: {
    rvaConstantWhereverPresent: 0,
    onePresentRun: 0,
    rvaConstantSinglePresenceInterval: 0,
    constantFromFirstAppearance: 0,
    presentInAllBuildsAndConstant: 0,
  },
  lines: [
    { build: 10240, maxUbr: 16384 },
    { build: 26100, maxUbr: 3000 },
    { build: 28000, maxUbr: 200 },
  ],
  buildLabels: BUILDS,
};

function objectKey(name: string): string {
  const digest = createHash("sha256").update(name).digest();
  return `index/rva/ntoskrnl.exe/x64/symbols/${symbolKeyFromDigest(new Uint8Array(digest))}.json.gz`;
}

function fakeEnv(): FakeEnv {
  const r2Store = new Map<string, Uint8Array>();
  const r2Gets = { count: 0 };
  const enc = (s: string) => new TextEncoder().encode(s);
  r2Store.set(objectKey("TestSym"), enc("") && gzipSync(Buffer.from(JSON.stringify(testHistory()))));
  r2Store.set(objectKey("ZeroSym"), gzipSync(Buffer.from(JSON.stringify(zeroHistory()))));
  r2Store.set("index/rva/ntoskrnl.exe/x64/meta.json", enc(JSON.stringify(META)));
  r2Store.set(
    `index/rva/ntoskrnl.exe/x64/names/${shardOf("TestSym")}.json`,
    enc(JSON.stringify({ TestSym: { firstBuild: "10.0.26100.1000", lastBuild: "10.0.28000.200" }, TestSymExtra: { firstBuild: "a", lastBuild: "b" } })),
  );

  const env = {
    INDEX: {
      async get(): Promise<unknown> { return null; },
      async put(): Promise<void> { throw new Error("read-only API must not write KV"); },
    },
    DUMPS: {
      async get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; json(): Promise<unknown> } | null> {
        r2Gets.count++;
        const v = r2Store.get(key);
        if (!v) return null;
        return {
          arrayBuffer: async () => new Uint8Array(v).buffer as ArrayBuffer,
          json: async () => JSON.parse(new TextDecoder().decode(v)),
        };
      },
    },
  } as unknown as FakeEnv;
  env.r2Store = r2Store;
  env.r2Gets = r2Gets;
  return env;
}

class FakeCache {
  private store = new Map<string, Response>();
  async match(req: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
    return this.store.get(key)?.clone();
  }
  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
    this.store.set(key, res.clone());
  }
  async delete(req: RequestInfo | URL): Promise<boolean> {
    const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
    return this.store.delete(key);
  }
}

const edgeCache = new FakeCache();
(globalThis as unknown as { caches: unknown }).caches = { default: edgeCache, open: async () => edgeCache };

describe("GET /rva-fn", () => {
  let env: FakeEnv;
  beforeEach(() => {
    env = fakeEnv();
  });

  it("emits the version-dispatch C for a known symbol", async () => {
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("cache-control")).toContain("max-age=3600");
    const body = await res.text();
    expect(body).toContain("size_t TestSym_rva_x64(uint32_t buildNumber, uint32_t ubr)");
    expect(body).toContain("#define DANTE_RVA_UNKNOWN ((size_t)-1)");
    expect(body).toContain("if (buildNumber == 26100 && ubr > 1000 && ubr < 3000) return DANTE_RVA_UNKNOWN;");
    expect(body).toContain("if (buildNumber == 28000 && ubr >= 100) return 0x3000;");
    expect(body).toContain("return DANTE_RVA_UNKNOWN; // build not in this corpus");
  });

  it("serves the second call from the isolate cache without another R2 read", async () => {
    await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym"), env);
    const afterFirst = env.r2Gets.count;
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym"), env);
    expect(res.status).toBe(200);
    expect(env.r2Gets.count).toBe(afterFirst);
  });

  it("404s an unknown symbol with name-index suggestions", async () => {
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSymMissing"), env);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    const body = (await res.json()) as { detail: string; suggestions?: string[] };
    expect(body.detail).toContain("TestSymMissing");
    // the query contains a known name: best-effort suggestion, ranked after
    // prefix and substring matches
    expect(body.suggestions).toContain("TestSym");

    const typo = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSymEx"), env);
    const typoBody = (await typo.json()) as { suggestions?: string[] };
    expect(typoBody.suggestions).toContain("TestSymExtra");
    expect(typoBody.suggestions).toContain("TestSym");
  });

  it("400s a missing symbol and a symbol+names conflict", async () => {
    const missing = await worker.fetch(new Request("https://api.example.com/rva-fn"), env);
    expect(missing.status).toBe(400);
    const both = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&names=TestSym"), env);
    expect(both.status).toBe(400);
  });

  it("503s a binary whose RVA index is not pushed", async () => {
    // the index is per-binary; fltmgr.sys has no objects in this fake R2
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&binary=fltmgr.sys"), env);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { detail: string }).detail).toContain("fltmgr.sys");
  });

  it("serves the same symbol name from a second binary's own index", async () => {
    // the symbol-key hash is over the NAME only, so ntoskrnl and netio.sys
    // objects share a digest — the per-binary prefix is what keeps them
    // apart. Give netio.sys a TestSym of its own and prove the worker reads
    // the right tree.
    const digest = createHash("sha256").update("TestSym").digest();
    const key = symbolKeyFromDigest(new Uint8Array(digest));
    env.r2Store.set(
      `index/rva/netio.sys/x64/symbols/${key}.json.gz`,
      gzipSync(Buffer.from(JSON.stringify({
        n: "TestSym", g: "gen-1",
        r: [{ from: "10.0.26100.1", to: "10.0.26100.1", rva: 0x9999, section: 5 }],
        p: [{ from: "10.0.26100.1", to: "10.0.26100.1" }],
      } as SymbolHistory))),
    );
    env.r2Store.set(
      "index/rva/netio.sys/x64/meta.json",
      new TextEncoder().encode(JSON.stringify({ ...META, binary: "netio.sys", builds: 1, buildLabels: ["10.0.26100.1"] })),
    );
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&binary=netio.sys&fmt=json"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { runs: Array<{ rva: number }> };
    expect(body.runs[0]!.rva).toBe(0x9999);
    // and the ntoskrnl tree is unaffected by the same name
    const nt = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&fmt=json"), env);
    const ntb = (await nt.json()) as { runs: Array<{ rva: number }> };
    expect(ntb.runs[0]!.rva).toBe(0x1000);
  });

  it("answers an honest (build, ubr) lookup with provenance", async () => {
    const hit = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&build=26100&ubr=1000"), env);
    expect(((await hit.json()) as Record<string, unknown>)).toMatchObject({
      symbol: "TestSym", build: 26100, ubr: 1000, rva: 0x1000, observed: true,
    });
    const gap = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&build=26100&ubr=1500"), env);
    const gapBody = (await gap.json()) as { rva: number | null; detail: string };
    expect(gapBody.rva).toBeNull();
    expect(gapBody.detail).toContain("presence changes");
    const floor = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&build=26100&ubr=0"), env);
    expect(((await floor.json()) as Record<string, unknown>)).toMatchObject({ rva: 0x1000, interpolated: true });
    const outside = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&build=9600"), env);
    expect(((await outside.json()) as { rva: number | null }).rva).toBeNull();
  });

  it("returns RVA 0 as a real observed value, never as the sentinel", async () => {
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=ZeroSym&build=10240&ubr=16384"), env);
    expect(((await res.json()) as Record<string, unknown>)).toMatchObject({ rva: 0, observed: true });
    const c = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=ZeroSym"), env);
    expect(await c.text()).toContain("return 0x0;");
  });

  it("emits fmt=json with the runs and presence behind the C", async () => {
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?symbol=TestSym&fmt=json"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { symbol: string; fn: string; generation: string; runs: unknown[]; presence: unknown[]; cSource: string };
    expect(body.symbol).toBe("TestSym");
    expect(body.fn).toBe("TestSym_rva_x64");
    expect(body.generation).toBe("gen-1");
    expect(body.runs).toHaveLength(3);
    expect(body.cSource).toContain("size_t TestSym_rva_x64");
  });

  it("answers a bulk whitelist, flagging unknown names without failing the batch", async () => {
    const res = await worker.fetch(new Request("https://api.example.com/rva-fn?names=TestSym,TestSymMissing"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { count: number; results: Array<{ symbol: string; ok: boolean }> };
    expect(body.count).toBe(2);
    expect(body.results[0]).toMatchObject({ symbol: "TestSym", ok: true });
    expect(body.results[1]).toMatchObject({ symbol: "TestSymMissing", ok: false });
  });

  it("caps names= at 32 (one R2 read per symbol)", async () => {
    const names = Array.from({ length: 33 }, (_, i) => `S${i}`).join(",");
    const res = await worker.fetch(new Request(`https://api.example.com/rva-fn?names=${names}`), env);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { detail: string }).detail).toContain("32");
  });
});

describe("POST /rva-fn", () => {
  let env: FakeEnv;
  beforeEach(() => {
    env = fakeEnv();
  });

  it("emits a bulk whitelist from a JSON body without caching", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/rva-fn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbols: ["TestSym", "Nope"] }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { count: number; results: Array<{ ok: boolean }> };
    expect(body.count).toBe(2);
    expect(body.results[0]!.ok).toBe(true);
    expect(body.results[1]!.ok).toBe(false);
  });

  it("rejects malformed bodies and oversized whitelists", async () => {
    const bad = await worker.fetch(
      new Request("https://api.example.com/rva-fn", { method: "POST", body: "not json" }),
      env,
    );
    expect(bad.status).toBe(400);
    const empty = await worker.fetch(
      new Request("https://api.example.com/rva-fn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env,
    );
    expect(empty.status).toBe(400);
    const big = await worker.fetch(
      new Request("https://api.example.com/rva-fn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbols: Array.from({ length: 33 }, (_, i) => `S${i}`) }),
      }),
      env,
    );
    expect(big.status).toBe(400);
  });
});
