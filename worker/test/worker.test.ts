import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { shardOf } from "@dante/shared";
import worker, { type Env } from "../src/worker.js";

/**
 * Worker tests with an in-process KV/R2 fake — the same contract miniflare
 * enforces, without the runtime dependency: read-only routing, CORS
 * allowlist, immutable vs volatile cache headers, ProblemDetail errors.
 */

interface FakeEnv extends Env {
  kvStore: Map<string, string>;
  r2Store: Map<string, Uint8Array>;
  r2Gets: { count: number };
}

function fakeEnv(): FakeEnv {
  const kvStore = new Map<string, string>();
  const r2Store = new Map<string, Uint8Array>();
  const r2Gets = { count: 0 };

  const index = {
    format: 1,
    updated: "2026-12-01T00:00:00Z",
    builds: [
      { buildnumber: "10.0.28000.3614", arch: "x64", binary: "ntoskrnl.exe",
        family: "Windows 11", osname: "26H2", buildHash: "a".repeat(64),
        timestamp: 1719000000, file: "dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br",
        pdbGuid: "b14557a9-9c5e-a9a5-8ae8-d68448d96a93", pdbAge: 6,
        pdbName: "ntkrnlmp.pdb", pdbAgeMsdl: 1, sizeOfImage: 21336064, peSha256: "c".repeat(64) },
      { buildnumber: "10.0.26100.1", arch: "x64", binary: "netio.sys",
        family: "Windows 11", osname: "24H2", buildHash: "b".repeat(64),
        timestamp: 1719000001, file: "dumps/netio.sys/x64/10.0.26100.1.json.br" },
    ],
  };
  kvStore.set("index", JSON.stringify(index));

  const dump = {
    format: 1, revision: 1, binary: "ntoskrnl.exe",
    typeTable: {},
    buildnumber: "10.0.28000.3614", arch: "x64", buildHash: "a".repeat(64),
    types: [{
      name: "_LIST_ENTRY", id: 4101, kind: "struct", sizeof: 16,
      data: [
        { name: "Flink", id: 4102, offset: 0, ordinal: 0 },
        { name: "Blink", id: 4102, offset: 8, ordinal: 1 },
      ],
      cSource: "//0x10 bytes (sizeof)\nstruct _LIST_ENTRY\n{\n    struct _LIST_ENTRY* Flink;    //0x0\n}; ",
    }],
    symbols: [
      { name: "KiInitializeKernel", rva: 0x1483a0, section: ".text", isFunction: true },
      { name: "MmPagedPoolEnd", rva: 0x34c2d0, section: ".data", isFunction: false },
    ],
  };
  // the unified contract: every bundle is brotli under the .json.br key
  r2Store.set(
    "dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br",
    new Uint8Array(brotliCompressSync(Buffer.from(JSON.stringify(dump), "utf-8"))),
  );

  // reverse type index, sharded like the pusher writes it
  const typeShard = { _LIST_ENTRY: { "ntoskrnl.exe": ["10.0.28000.3614"] } };
  r2Store.set(
    `index/types/${shardOf("_LIST_ENTRY")}.json`,
    new TextEncoder().encode(JSON.stringify(typeShard)),
  );

  // timeline shard for the fake binary: change points only
  const shard = {
    binary: "ntoskrnl.exe",
    arch: "x64",
    types: {
      _LIST_ENTRY: {
        type: "_LIST_ENTRY",
        binary: "ntoskrnl.exe",
        arch: "x64",
        states: [
          {
            from: "10.0.28000.3614", sizeof: 16,
            fields: { Flink: 0, Blink: 8, Inner: 4 },
            types: { Inner: "_INNER" },
          },
          {
            from: "10.0.28000.4000", sizeof: 24,
            fields: { Flink: 0, Blink: 8, Inner: 4 },
            types: { Inner: "_INNER" },
          },
        ],
      },
    },
  };
  const shardKey = (() => {
    let h = 0;
    for (let i = 0; i < "_LIST_ENTRY".length; i++) h = (h * 31 + "_LIST_ENTRY".charCodeAt(i)) >>> 0;
    return `timelines/ntoskrnl.exe/x64/${h % 16}.json`;
  })();
  r2Store.set(shardKey, new TextEncoder().encode(JSON.stringify(shard)));

  // a type present at both seeded builds but absent between them: the F1 shape
  const gappedShard = {
    binary: "ntoskrnl.exe",
    arch: "x64",
    types: {
      _GAPPED: {
        type: "_GAPPED",
        binary: "ntoskrnl.exe",
        arch: "x64",
        states: [{ from: "10.0.28000.3614", sizeof: 16, fields: { Q: 4 } }],
        presence: [
          { from: "10.0.28000.3614", to: "10.0.28000.3614" },
          { from: "10.0.28000.4000", to: "10.0.28000.4000" },
        ],
      },
    },
  };
  const gappedKey = (() => {
    let h = 0;
    for (let i = 0; i < "_GAPPED".length; i++) h = (h * 31 + "_GAPPED".charCodeAt(i)) >>> 0;
    return `timelines/ntoskrnl.exe/x64/${h % 16}.json`;
  })();
  r2Store.set(gappedKey, new TextEncoder().encode(JSON.stringify(gappedShard)));

  // a nested type, so "Inner.Value" resolves through it
  const innerIndex = {
    type: "_INNER", binary: "ntoskrnl.exe", arch: "x64",
    states: [
      { from: "10.0.28000.3614", sizeof: 8, fields: { Value: 4 } },
      { from: "10.0.28000.4000", sizeof: 8, fields: { Value: 8 } },
    ],
  };
  const innerKey = (() => {
    let h = 0;
    for (let i = 0; i < "_INNER".length; i++) h = (h * 31 + "_INNER".charCodeAt(i)) >>> 0;
    return `timelines/ntoskrnl.exe/x64/${h % 16}.json`;
  })();
  const innerShard = { types: { _INNER: innerIndex } };
  r2Store.set(innerKey, new TextEncoder().encode(JSON.stringify(innerShard)));

  // a later build: MmPagedPoolEnd removed, NtCreateFile added, and
  // KiInitializeKernel merely MOVED (RVA change must not count)
  const newer = {
    ...dump,
    buildnumber: "10.0.28000.4000",
    symbols: [
      { name: "KiInitializeKernel", rva: 0x149000, section: ".text", isFunction: true },
      { name: "NtCreateFile", rva: 0x500000, section: ".text", isFunction: true },
    ],
  };
  r2Store.set(
    "dumps/ntoskrnl.exe/x64/10.0.28000.4000.json.br",
    new Uint8Array(brotliCompressSync(Buffer.from(JSON.stringify(newer), "utf-8"))),
  );

  // the multi-binary contract: non-ntoskrnl bundles are brotli in R2 under
  // the .json.br key (the same bytes the local store wrote)
  const netio = {
    ...dump,
    binary: "netio.sys",
    buildnumber: "10.0.26100.1",
    buildHash: "b".repeat(64),
    symbols: [
      { name: "NetioShutdown", rva: 0x1a2b3, section: ".text", isFunction: true },
    ],
  };
  r2Store.set(
    "dumps/netio.sys/x64/10.0.26100.1.json.br",
    new Uint8Array(brotliCompressSync(Buffer.from(JSON.stringify(netio), "utf-8"))),
  );

  const env = {
    kvStore, r2Store,
    INDEX: {
      async get(key: string, type: "json"): Promise<unknown> {
        const v = kvStore.get(key);
        return v ? JSON.parse(v) : null;
      },
      async put(): Promise<void> { throw new Error("read-only API must not write KV"); },
    },
    DUMPS: {
      async get(key: string): Promise<{
        key: string;
        body: ReadableStream<Uint8Array> | null;
        text(): Promise<string>;
        arrayBuffer(): Promise<ArrayBuffer>;
        json(): Promise<unknown>;
      } | null> {
        r2Gets.count++;
        const v = r2Store.get(key);
        if (!v) return null;
        return {
          key,
          body: new Response(v.slice()).body,
          text: async () => new TextDecoder().decode(v),
          arrayBuffer: async () => v.slice().buffer as ArrayBuffer,
          json: async () => JSON.parse(new TextDecoder().decode(v)),
        };
      },
    },
  } as unknown as FakeEnv;
  env.r2Gets = r2Gets;
  return env;
}

class FakeCache {
  private store = new Map<string, Response>();
  private keyOf(req: RequestInfo | URL): string {
    if (typeof req === "string") return req;
    if (req instanceof URL) return req.toString();
    return req.url;
  }
  async match(req: RequestInfo | URL): Promise<Response | undefined> {
    return this.store.get(this.keyOf(req))?.clone();
  }
  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    this.store.set(this.keyOf(req), res.clone());
  }
  async delete(req: RequestInfo | URL): Promise<boolean> {
    return this.store.delete(this.keyOf(req));
  }
  get size(): number {
    return this.store.size;
  }
}

const edgeCache = new FakeCache();
(globalThis as unknown as { caches: unknown }).caches = {
  default: edgeCache,
  open: async () => edgeCache,
};

describe("worker: routing + contract", () => {
  let env: ReturnType<typeof fakeEnv>;
  beforeEach(() => {
    env = fakeEnv();
    edgeCache.delete("https://api.example.com/builds");
    edgeCache.delete("https://api.example.com/builds?types=0");
    edgeCache.delete("https://api.example.com/dump?version=10.0.28000.3614");
  });

  it("GET /builds serves the index with volatile cache + CORS for allowed origin", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds", {
        headers: { origin: "https://getrektboy724.github.io" },
      }),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ builds: unknown[] }>();
    expect(body.builds).toHaveLength(2);
    expect(res.headers.get("cache-control")).toContain("max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://getrektboy724.github.io");
  });

  it("GET /builds serves the build index without the reverse type index", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds"), env);
    expect(res.status).toBe(200);
    const body = await res.json<Record<string, unknown>>();
    expect(body.builds).toHaveLength(2);
    // KV caps a value at 25MiB; the reverse index lives in R2 shards
    expect(body).not.toHaveProperty("types");
    expect(body.format).toBe(1);
  });

  it("GET /dump serves one build's document", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/dump?version=10.0.28000.3614"), env);
    expect(res.status).toBe(200);
    // brotli objects stream raw (no content-encoding header: the platform
    // strips it, so pinning it would pin the wrong contract); the test has
    // no HTTP hop to decode, so the client side is explicit
    const body = JSON.parse(
      brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString("utf8"),
    ) as { buildnumber: string; types: unknown[] };
    expect(body.buildnumber).toBe("10.0.28000.3614");
    expect(body.types).toHaveLength(1);
    expect(res.headers.get("cache-control")).toContain("max-age=86400");
  });

  it("GET /dump requires version and 404s an unknown build", async () => {
    const missing = await worker.fetch(
      new Request("https://api.example.com/dump"), env);
    expect(missing.status).toBe(400);
    const unknown = await worker.fetch(
      new Request("https://api.example.com/dump?version=10.0.1.1"), env);
    expect(unknown.status).toBe(404);
  });

  it("GET /dump streams a brotli-stored binary raw (no encoding header)", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/dump?version=10.0.26100.1&binary=netio.sys"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/json");
    // the client side of the contract: the body IS the brotli bytes
    const body = new Uint8Array(await res.arrayBuffer());
    const doc = JSON.parse(
      brotliDecompressSync(Buffer.from(body)).toString("utf-8")) as {
        binary: string; buildnumber: string;
      };
    expect(doc.binary).toBe("netio.sys");
    expect(doc.buildnumber).toBe("10.0.26100.1");
    expect(res.headers.get("cache-control")).toContain("max-age=86400");
  });

  it("GET /builds/:version/types decodes a brotli bundle in-worker (?binary=)", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.26100.1/types?binary=netio.sys"), env);
    expect(res.status).toBe(200);
    const body = await res.json<Array<{ name: string; kind: string }>>();
    expect(body.map((t) => t.name)).toContain("_LIST_ENTRY");
  });

  it("GET /builds/:version/types/:name resolves fields from a brotli bundle (?binary=)", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.26100.1/types/_LIST_ENTRY?binary=netio.sys"), env);
    expect(res.status).toBe(200);
    const body = await res.json<{ name: string; buildnumber?: string; fields: Array<{ name: string }> }>();
    expect(body.name).toBe("_LIST_ENTRY");
    expect(body.fields.map((f) => f.name)).toEqual(["Flink", "Blink"]);
  });

  it("serves a build still on the legacy identity-JSON key (migration fallback)", async () => {
    // a build whose .json.br object has not landed: the worker must fall
    // back to the pre-unification .json key instead of 404ing
    const version = "10.0.28000.7777";
    const seed = JSON.parse(
      brotliDecompressSync(Buffer.from(env.r2Store.get("dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br")!)).toString("utf-8"),
    ) as Record<string, unknown>;
    env.r2Store.set(
      `dumps/ntoskrnl.exe/x64/${version}.json`,
      new TextEncoder().encode(JSON.stringify({ ...seed, buildnumber: version })),
    );
    const res = await worker.fetch(
      new Request(`https://api.example.com/builds/${version}/types`), env);
    expect(res.status).toBe(200);
    const body = await res.json<Array<{ name: string }>>();
    expect(body.map((t) => t.name)).toContain("_LIST_ENTRY");
  });

  it("a brotli binary's build 404s under the default ntoskrnl binary", async () => {
    // buildnumber spaces differ per binary; without binary= the netio
    // version must not resolve against ntoskrnl keys
    const res = await worker.fetch(
      new Request("https://api.example.com/dump?version=10.0.26100.1"), env);
    expect(res.status).toBe(404);
  });

  it("CORS: responses vary on Origin (edge cache must not cross-serve)", async () => {
    // the ACAO header depends on the request origin, so a shared cache entry
    // would hand one origin's grant to another (or drop a legitimate one)
    const withOrigin = await worker.fetch(
      new Request("https://api.example.com/builds", {
        headers: { origin: "https://getrektboy724.github.io" },
      }),
      env,
    );
    expect(withOrigin.headers.get("vary")?.toLowerCase()).toContain("origin");

    const withoutOrigin = await worker.fetch(
      new Request("https://api.example.com/builds"), env);
    expect(withoutOrigin.headers.get("vary")?.toLowerCase()).toContain("origin");
  });

  it("edge cache: a second request is served without touching R2, with CORS re-applied", async () => {
    // a build no earlier test has fetched, so the isolate's own dump Map is
    // cold and any saving observed is the edge cache's
    const version = "10.0.28000.9999";
    const seed = JSON.parse(
      brotliDecompressSync(Buffer.from(env.r2Store.get("dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br")!)).toString("utf-8"),
    ) as Record<string, unknown>;
    env.r2Store.set(
      `dumps/ntoskrnl.exe/x64/${version}.json.br`,
      new Uint8Array(brotliCompressSync(Buffer.from(JSON.stringify({ ...seed, buildnumber: version }), "utf-8"))),
    );

    const first = await worker.fetch(
      new Request(`https://api.example.com/dump?version=${version}`, {
        headers: { origin: "https://project-dante.com" },
      }),
      env,
    );
    expect(first.status).toBe(200);
    const firstBody = await first.text();

    // second request, different origin: the body comes from cache but the
    // grant must be recomputed for this origin, never inherited
    const second = await worker.fetch(
      new Request(`https://api.example.com/dump?version=${version}`, {
        headers: { origin: "https://getrektboy724.github.io" },
      }),
      env,
    );
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(firstBody);
    // one R2 read for two requests: the second was served from the edge cache
    expect(env.r2Gets.count).toBe(1);
    expect(second.headers.get("access-control-allow-origin"))
      .toBe("https://getrektboy724.github.io");

    const anon = await worker.fetch(
      new Request(`https://api.example.com/dump?version=${version}`), env);
    expect(anon.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("edge cache: error responses are never stored", async () => {
    const miss = await worker.fetch(
      new Request("https://api.example.com/dump?version=10.0.9.9"), env);
    expect(miss.status).toBe(404);
    expect(await edgeCache.match("https://api.example.com/dump?version=10.0.9.9"))
      .toBeUndefined();
  });

  it("CORS: disallowed origin gets no ACAO header", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds", {
        headers: { origin: "https://evil.example.com" },
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("GET /builds/:v/types lists type summaries with immutable cache", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.28000.3614/types"), env);
    expect(res.status).toBe(200);
    const body = await res.json<Array<{ name: string; kind: string }>>();
    expect(body).toEqual([{ name: "_LIST_ENTRY", kind: "struct", sizeof: 16 }]);
    expect(res.headers.get("cache-control")).toContain("max-age=86400");
  });

  it("GET /builds/:v/downloads emits msdl links computed from the index", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.28000.3614/downloads"), env);
    expect(res.status).toBe(200);
    const body = await res.json<{ pdb: { name: string; url: string }; pe: { url: string; sha256: string } }>();
    expect(body.pdb.name).toBe("ntkrnlmp.pdb");
    // the msdl age (RSDS age), NOT the PDB-header age (6) — msdl 404s that
    expect(body.pdb.url).toBe(
      "https://msdl.microsoft.com/download/symbols/ntkrnlmp.pdb/B14557A99C5EA9A58AE8D68448D96A931/ntkrnlmp.pdb",
    );
    // timestamp hex uppercase, image size hex lowercase — msdl's path form
    expect(body.pe.url).toBe(
      "https://msdl.microsoft.com/download/symbols/ntoskrnl.exe/6675DBC01459000/ntoskrnl.exe",
    );
    expect(body.pe.sha256).toBe("c".repeat(64));
    expect(res.headers.get("cache-control")).toContain("max-age=86400");
  });

  it("GET /builds/:v/downloads is PDB-only (pe null) without sizeOfImage, 404s unknown", async () => {
    const partial = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.26100.1/downloads?binary=netio.sys"), env);
    expect(partial.status).toBe(200);
    const body = await partial.json<{ pdb: null; pe: null }>();
    expect(body.pdb).toBeNull();
    expect(body.pe).toBeNull();

    const missing = await worker.fetch(
      new Request("https://api.example.com/builds/9.9.9999.9/downloads"), env);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/problem+json");
  });

  it("GET /builds/:v/types/:name returns the full type incl. cSource", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.28000.3614/types/_LIST_ENTRY"), env);
    expect(res.status).toBe(200);
    const body = await res.json<{ name: string; cSource: string; data: unknown[] }>();
    expect(body.name).toBe("_LIST_ENTRY");
    expect(body.cSource).toContain("Flink");
    expect(body.data).toHaveLength(2);
  });

  describe("GET /pdb", () => {
    const PDB_URL = "https://api.example.com/pdb?name=ntkrnlmp.pdb&guid=b14557a9-9c5e-a9a5-8ae8-d68448d96a93&age=1";
    let upstream: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      upstream = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));
      vi.stubGlobal("fetch", upstream);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      edgeCache.delete(PDB_URL);
    });

    it("streams the symbol server's body through with no-store and never touches the edge cache", async () => {
      const before = edgeCache.size;
      const res = await worker.fetch(new Request(PDB_URL), env);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(edgeCache.size).toBe(before);
      expect(upstream).toHaveBeenCalledTimes(1);
    });

    it("sends no visitor-identifying header to the symbol server", async () => {
      await worker.fetch(
        new Request(PDB_URL, { headers: { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" } }),
        env,
      );
      const sent = upstream.mock.calls[0]![0] as Request;
      expect(sent.url).toBe(
        "https://msdl.microsoft.com/download/symbols/ntkrnlmp.pdb/B14557A99C5EA9A58AE8D68448D96A931/ntkrnlmp.pdb",
      );
      for (const h of ["cf-connecting-ip", "x-forwarded-for", "true-client-ip", "x-real-ip"]) {
        expect(sent.headers.get(h)).toBe("");
      }
    });

    it("400s on a malformed parameter without calling the symbol server", async () => {
      for (const q of [
        "name=..%2Fetc.pdb&guid=b14557a99c5ea9a58ae8d68448d96a93&age=1",
        "name=ntkrnlmp.pdb&guid=zzzz&age=1",
        "name=ntkrnlmp.pdb&guid=b14557a99c5ea9a58ae8d68448d96a93&age=0",
        "name=ntkrnlmp.exe&guid=b14557a99c5ea9a58ae8d68448d96a93&age=1",
      ]) {
        const res = await worker.fetch(new Request(`https://api.example.com/pdb?${q}`), env);
        expect(res.status).toBe(400);
        expect(res.headers.get("content-type")).toContain("application/problem+json");
      }
      expect(upstream).not.toHaveBeenCalled();
    });

    it("passes a symbol-server 404 through as a problem, and a transport failure as 502", async () => {
      upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
      const missing = await worker.fetch(new Request(PDB_URL), env);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("content-type")).toContain("application/problem+json");

      upstream.mockRejectedValueOnce(new Error("connection reset"));
      const down = await worker.fetch(new Request(PDB_URL), env);
      expect(down.status).toBe(502);
      expect(down.headers.get("content-type")).toContain("application/problem+json");
    });

    it("does not answer POST", async () => {
      const res = await worker.fetch(new Request("https://api.example.com/pdb", { method: "POST" }), env);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  it("unknown type is RFC7807 404 problem+json", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds/10.0.28000.3614/types/_NOPE"), env);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = await res.json<{ title: string }>();
    expect(body.title).toBe("Not found");
  });

  it("GET /types/:name/builds reverse-index lookup", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/types/_LIST_ENTRY/builds"), env);
    expect(res.status).toBe(200);
    const body = await res.json<{ locations: Record<string, string[]> }>();
    expect(body.locations["ntoskrnl.exe"]).toEqual(["10.0.28000.3614"]);
  });

  it("GET /symbols?q= searches within a build; missing build= is 400", async () => {
    const ok = await worker.fetch(
      new Request("https://api.example.com/symbols?q=Ki&build=10.0.28000.3614"), env);
    const hits = await ok.json<Array<{ name: string }>>();
    expect(hits).toHaveLength(1);
    expect(hits[0]!.name).toBe("KiInitializeKernel");

    const bad = await worker.fetch(
      new Request("https://api.example.com/symbols?q=Ki"), env);
    expect(bad.status).toBe(400);
  });

  it("GET /symbols/diff reports presence changes between builds", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/symbols/diff?from=10.0.28000.3614&to=10.0.28000.4000"), env);
    expect(res.status).toBe(200);
    const body = await res.json<{
      counts: Record<string, number>;
      changes: Array<{ name: string; kind: string }>;
    }>();
    // presence only: the moved symbol is not a change
    expect(body.counts).toEqual({ total: 2, ADDED: 1, REMOVED: 1 });
    expect(body.changes).toContainEqual({ name: "NtCreateFile", kind: "ADDED", rva: 0x500000 });
    expect(body.changes).toContainEqual({ name: "MmPagedPoolEnd", kind: "REMOVED" });

    const same = await worker.fetch(
      new Request("https://api.example.com/symbols/diff?from=10.0.28000.3614&to=10.0.28000.3614"), env);
    expect((await same.json<{ counts: { total: number } }>()).counts.total).toBe(0);

    const missing = await worker.fetch(
      new Request("https://api.example.com/symbols/diff?from=10.0.28000.3614"), env);
    expect(missing.status).toBe(400);
  });

  it("GET /symbols and /symbols/diff honor binary=", async () => {
    // the default (ntoskrnl) must NOT find the netio build
    const search = await worker.fetch(
      new Request("https://api.example.com/symbols?q=Netio&build=10.0.26100.1&binary=netio.sys"), env);
    expect(search.status).toBe(200);
    const hits = await search.json<Array<{ name: string }>>();
    expect(hits.map((h) => h.name)).toEqual(["NetioShutdown"]);

    const asDefault = await worker.fetch(
      new Request("https://api.example.com/symbols?q=Netio&build=10.0.26100.1"), env);
    expect(asDefault.status).toBe(404);

    const diff = await worker.fetch(
      new Request("https://api.example.com/symbols/diff?from=10.0.26100.1&to=10.0.26100.1&binary=netio.sys"), env);
    expect(diff.status).toBe(200);
    expect((await diff.json<{ counts: { total: number } }>()).counts.total).toBe(0);
  });

  it("GET /diff whitelists symbols and reports movement with rva=1", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/diff?from=10.0.28000.3614&to=10.0.28000.4000" +
          "&symbols=KiInitializeKernel,MmPagedPoolEnd,Nope&rva=1",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      symbols: { changes: Array<{ name: string; kind: string; rvaDelta?: number }> };
    }>();
    const byName = new Map(body.symbols.changes.map((c) => [c.name, c]));
    // moved (0x1483a0 -> 0x149000) — reported only because it is whitelisted
    expect(byName.get("KiInitializeKernel")).toMatchObject({ kind: "MOVED", rvaDelta: 0xc60 });
    expect(byName.get("MmPagedPoolEnd")).toMatchObject({ kind: "REMOVED" });
    expect(byName.get("Nope")).toMatchObject({ kind: "NOT_FOUND" });
  });

  it("GET /diff resolves nested field paths to absolute offsets", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/diff?from=10.0.28000.3614&to=10.0.28000.3614" +
          "&fields=_LIST_ENTRY.Flink,_LIST_ENTRY.Blink",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      fields: Array<{ spec: string; kind: string; fromOffset?: number; toOffset?: number }>;
    }>();
    expect(body.fields).toHaveLength(2);
    expect(body.fields[0]).toMatchObject({ spec: "_LIST_ENTRY.Flink", kind: "UNCHANGED", toOffset: 0 });
    expect(body.fields[1]).toMatchObject({ spec: "_LIST_ENTRY.Blink", kind: "UNCHANGED", toOffset: 8 });
  });

  it("GET /diff rejects an empty whitelist", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/diff?from=10.0.28000.3614&to=10.0.28000.4000"), env);
    expect(res.status).toBe(400);
  });

  it("POST /diff accepts a JSON body and is not cached", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          from: "10.0.28000.3614",
          to: "10.0.28000.4000",
          symbols: ["KiInitializeKernel", "Nope"],
          rva: true,
        }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    // a body this large was never cacheable; POST results must not be cached
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json<{ symbols: { changes: Array<{ name: string; kind: string }> } }>();
    const byName = new Map(body.symbols.changes.map((c) => [c.name, c.kind]));
    expect(byName.get("KiInitializeKernel")).toBe("MOVED");
    expect(byName.get("Nope")).toBe("NOT_FOUND");
  });

  it("POST /diff accepts {spec} objects as well as plain strings", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          from: "10.0.28000.3614",
          to: "10.0.28000.3614",
          fields: [{ spec: "_LIST_ENTRY.Flink" }, "_LIST_ENTRY.Blink"],
        }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ fields: Array<{ spec: string; kind: string; toOffset?: number }> }>();
    expect(body.fields).toHaveLength(2);
    expect(body.fields[0]).toMatchObject({ spec: "_LIST_ENTRY.Flink", kind: "UNCHANGED", toOffset: 0 });
  });

  it("POST /diff refuses unknown per-spec keys instead of ignoring them", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          from: "10.0.28000.3614",
          to: "10.0.28000.4000",
          types: [{ spec: "_LIST_ENTRY", depth: 1 }],
        }),
      }),
      env,
    );
    expect(res.status).toBe(400);
    const body = await res.json<{ detail: string }>();
    expect(body.detail).toContain("depth");
  });

  it("POST /diff rejects a malformed body", async () => {
    const badJson = await worker.fetch(
      new Request("https://api.example.com/diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      env,
    );
    expect(badJson.status).toBe(400);

    const empty = await worker.fetch(
      new Request("https://api.example.com/diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: "10.0.28000.3614", to: "10.0.28000.4000" }),
      }),
      env,
    );
    expect(empty.status).toBe(400);
  });

  it("POST is still refused outside /diff", async () => {
    const res = await worker.fetch(
      new Request("https://api.example.com/builds", { method: "POST" }), env);
    expect(res.status).toBe(405);
  });

  it("GET /diff attaches pseudocode to every mode", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/diff?from=10.0.28000.3614&to=10.0.28000.4000" +
          "&types=_LIST_ENTRY&symbols=KiInitializeKernel" +
          "&fields=_LIST_ENTRY.Flink&rva=1",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      types: Array<{ name: string; pseudocode?: string }>;
      symbols: { pseudocode?: string };
      fieldsPseudocode?: string;
    }>();
    // type result carries a layout comparison
    expect(body.types[0]!.pseudocode).toContain("_LIST_ENTRY: layout comparison");
    // symbols carry a build-aware RVA lookup
    expect(body.symbols.pseudocode).toContain("KiInitializeKernel_rva");
    // field paths carry a build-aware offset lookup
    expect(body.fieldsPseudocode).toContain("_LIST_ENTRY.Flink: offset across builds");
  });

  it("GET /timeline reads the sharded index, not full builds", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      type: string;
      states: Array<{ from: string; fields: Record<string, number> }>;
      fieldHistories: Array<{ path: string; points: Array<{ offset: number | null }> }>;
      pseudocode: string;
    }>();
    expect(body.type).toBe("_LIST_ENTRY");
    expect(body.states.length).toBeGreaterThan(0);
    // change points only: the layout is identical across both builds
    expect(body.states[0]!.fields.Flink).toBe(0);
    expect(body.fieldHistories.find((h) => h.path === "Blink")!.points[0]!.offset).toBe(8);
    expect(body.pseudocode).toContain("layout state");
  });

  it("GET /timeline defaults to the kernel even when another binary's build sorts first", async () => {
    // the production incident: a ci.dll build tied 28000.3779 and sorted to
    // index position 0, and the route's old builds[0].binary default sent
    // every binary-less timeline request to a symbols-only namespace
    const kv = env as unknown as { kvStore: Map<string, string> };
    const idx = JSON.parse(kv.kvStore.get("index")!) as {
      builds: Array<Record<string, unknown>>;
    };
    const first = idx.builds[0]!;
    const stranger = { ...first, buildnumber: "10.0.28000.3779", binary: "ci.dll", arch: "x64" };
    kv.kvStore.set("index", JSON.stringify({ ...idx, builds: [stranger, ...idx.builds] }));

    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ type: string }>();
    expect(body.type).toBe("_LIST_ENTRY");
  });

  it("GET /timeline returns the pairwise change table", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    const body = await res.json<{
      transitions: Array<{ from: string; to: string; changes: Array<{ path: string; kind: string }> }>;
    }>();
    // the two seeded states differ only in sizeof, so the table is empty but
    // present — the site renders "no field changes" from it
    expect(Array.isArray(body.transitions)).toBe(true);
  });

  it("GET /timeline marks absence windows and returns presence (F1)", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_GAPPED" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      presence: Array<{ from: string; to: string }>;
      pseudocode: string;
    }>();
    expect(body.presence).toEqual([
      { from: "10.0.28000.3614", to: "10.0.28000.3614" },
      { from: "10.0.28000.4000", to: "10.0.28000.4000" },
    ]);
    expect(body.pseudocode).toContain("#define WINVER_AFTER(b, u)");
    expect(body.pseudocode).toContain(
      "if (WINVER_AFTER(28000, 3614) && !WINVER_AT_LEAST(28000, 4000)) return SIZE_MAX; // absent",
    );
  });

  it("GET /timeline honours the fields whitelist", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY&fields=Flink" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      states: Array<{ fields: Record<string, number> }>;
      fieldHistories: Array<{ path: string }>;
    }>();
    expect(body.fieldHistories.map((h) => h.path)).toEqual(["Flink"]);
    expect(Object.keys(body.states[0]!.fields)).toEqual(["Flink"]);
  });

  it("GET /timeline resolves a nested field path through its own index", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY&fields=Inner.Value" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      fieldHistories: Array<{ path: string; points: Array<{ offset: number | null }> }>;
      pseudocode: string;
    }>();
    const h = body.fieldHistories.find((x) => x.path === "Inner.Value");
    expect(h, "nested history present").toBeDefined();
    // Inner at 0x4 in _LIST_ENTRY + Value at 0x4 then 0x8 in _INNER
    expect(h!.points.map((p) => p.offset)).toEqual([8, 12]);
    expect(body.pseudocode).toContain("Inner.Value");
  });

  it("a nested-only whitelist does not fall back to every field", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY&fields=Inner.Value" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    const body = await res.json<{ fieldHistories: Array<{ path: string }>; states: Array<{ fields: Record<string, number> }> }>();
    // exactly the requested spec — not the type's own members as well
    expect(body.fieldHistories.map((h) => h.path)).toEqual(["Inner.Value"]);
    expect(Object.keys(body.states[0]!.fields)).toEqual(["Inner.Value"]);
  });

  it("GET /timeline accepts a spec that names its own root", async () => {
    const res = await worker.fetch(
      new Request(
        "https://api.example.com/timeline?type=_LIST_ENTRY&fields=_LIST_ENTRY.Inner.Value" +
          "&from=10.0.28000.3614&to=10.0.28000.4000",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ fieldHistories: Array<{ path: string; points: Array<{ offset: number | null }> }> }>();
    const h = body.fieldHistories.find((x) => x.path === "_LIST_ENTRY.Inner.Value");
    expect(h!.points.map((p) => p.offset)).toEqual([8, 12]);
  });

  it("GET /timeline rejects a missing type or range", async () => {
    const noType = await worker.fetch(
      new Request("https://api.example.com/timeline?from=a&to=b"), env);
    expect(noType.status).toBe(400);

    const noRange = await worker.fetch(
      new Request("https://api.example.com/timeline?type=_LIST_ENTRY"), env);
    expect(noRange.status).toBe(400);

    const unknown = await worker.fetch(
      new Request("https://api.example.com/timeline?type=_NOPE&from=a&to=b"), env);
    expect(unknown.status).toBe(404);
  });

  it("non-GET is 405; unknown route is 404", async () => {
    const post = await worker.fetch(
      new Request("https://api.example.com/builds", { method: "POST" }), env);
    expect(post.status).toBe(405);

    const noroute = await worker.fetch(
      new Request("https://api.example.com/nope"), env);
    expect(noroute.status).toBe(404);
  });
});
