import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { bulkPut, bulkDelete } from "../scripts/r2-bulk.js";
import { pushRvaIndex } from "../scripts/push-rva.js";

interface Captured {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

interface Harness {
  endpoint: string;
  requests: Captured[];
  close: () => Promise<void>;
}

async function serve(
  handler: (req: Captured, res: ServerResponse, index: number) => void,
): Promise<Harness> {
  const requests: Captured[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const captured: Captured = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(captured);
      handler(captured, res, requests.length - 1);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr == null || typeof addr === "string") throw new Error("no port");
  return {
    endpoint: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const CREDS = {
  accessKeyId: "AKIAFAKEACCESSKEY",
  secretAccessKey: "fakeSecretKeyForOfflineSigningOnly",
  bucket: "test-bucket",
};

const tempDirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "dante-rva-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("bulkPut", () => {
  it("PUTs to the bucket path with payload and encoding headers signed by SigV4", async () => {
    const h = await serve((_req, res) => res.writeHead(200).end());
    try {
      const gz = gzipSync(Buffer.from('{"n":"X"}'));
      const result = await bulkPut(
        [
          { key: "index/rva/sym.json.gz", body: gz, contentType: "application/json", contentEncoding: "gzip" },
          { key: "index/rva/meta.json", body: Buffer.from("{}"), contentType: "application/json" },
        ],
        { ...CREDS, endpoint: h.endpoint },
      );
      expect(result.pushed).toBe(2);
      expect(result.failed).toEqual([]);
      expect(h.requests).toHaveLength(2);
      const byUrl = new Map(h.requests.map((r) => [r.url, r]));
      const first = byUrl.get("/test-bucket/index/rva/sym.json.gz");
      expect(first?.method).toBe("PUT");
      expect(first?.headers["content-encoding"]).toBe("gzip");
      expect(first?.body.equals(gz)).toBe(true);
      expect(String(first?.headers.authorization)).toMatch(/^AWS4-HMAC-SHA256 /);
      const meta = byUrl.get("/test-bucket/index/rva/meta.json");
      expect(meta?.headers["content-encoding"]).toBeUndefined();
      expect(meta?.body.toString()).toBe("{}");
    } finally {
      await h.close();
    }
  }, 15_000);

  it("retries a 5xx and then succeeds", async () => {
    const h = await serve((_req, res, i) => {
      if (i === 0) res.writeHead(500).end("boom");
      else res.writeHead(200).end();
    });
    try {
      const result = await bulkPut([{ key: "k", body: Buffer.from("x") }], { ...CREDS, endpoint: h.endpoint });
      expect(result.pushed).toBe(1);
      expect(result.failed).toEqual([]);
      expect(h.requests).toHaveLength(2);
    } finally {
      await h.close();
    }
  }, 15_000);

  it("does not retry a non-retryable client error", async () => {
    const h = await serve((_req, res) => res.writeHead(403).end("denied"));
    try {
      const result = await bulkPut([{ key: "k", body: Buffer.from("x") }], { ...CREDS, endpoint: h.endpoint });
      expect(result.pushed).toBe(0);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]?.error).toContain("403");
      expect(h.requests).toHaveLength(1);
    } finally {
      await h.close();
    }
  }, 15_000);

  it("bounds in-flight requests to the configured concurrency", async () => {
    let inFlight = 0;
    let peak = 0;
    const h = await serve((_req, res) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      setTimeout(() => {
        inFlight--;
        res.writeHead(200).end();
      }, 20);
    });
    try {
      const jobs = Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`, body: Buffer.from("x") }));
      const result = await bulkPut(jobs, { ...CREDS, endpoint: h.endpoint, concurrency: 4 });
      expect(result.pushed).toBe(20);
      expect(peak).toBeLessThanOrEqual(4);
    } finally {
      await h.close();
    }
  }, 15_000);
});

describe("bulkDelete", () => {
  it("posts DeleteObjects batches of up to 1000 keys with quiet mode", async () => {
    const h = await serve((_req, res) => res.writeHead(200).end());
    try {
      const keys = Array.from({ length: 1500 }, (_, i) => `dumps/ntoskrnl.exe/x64/10.0.1.${i}.json`);
      const result = await bulkDelete(keys, { ...CREDS, endpoint: h.endpoint });
      expect(result.deleted).toBe(1500);
      expect(result.failed).toHaveLength(0);
      expect(h.requests).toHaveLength(2);
      const first = h.requests[0]!;
      expect(first.method).toBe("POST");
      expect(first.url).toBe(`/${CREDS.bucket}?delete=`);
      const bodies = h.requests.map((r) => r.body.toString("utf8")).join("");
      for (const k of [keys[0]!, keys[999]!, keys[1000]!, keys[1499]!]) {
        expect(bodies).toContain(`<Key>${k}</Key>`);
      }
      expect(bodies).toContain("<Quiet>true</Quiet>");
    } finally {
      await h.close();
    }
  }, 15_000);

  it("records a failed batch without throwing", async () => {
    const h = await serve((_req, res) => res.writeHead(403).end("denied"));
    try {
      const result = await bulkDelete(["k1", "k2"], { ...CREDS, endpoint: h.endpoint });
      expect(result.deleted).toBe(0);
      expect(result.failed.map((f) => f.key)).toEqual(["k1", "k2"]);
    } finally {
      await h.close();
    }
  }, 15_000);
});

describe("pushRvaIndex", () => {
  function makeArtifacts(root: string): { dir: string; manifest: string } {
    const dir = join(root, "rva-index");
    mkdirSync(join(dir, "symbols"), { recursive: true });
    mkdirSync(join(dir, "names"), { recursive: true });
    writeFileSync(
      join(dir, "symbols", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json.gz"),
      gzipSync(Buffer.from(JSON.stringify({ n: "Sym", g: "gen", r: [], p: [] }))),
    );
    writeFileSync(join(dir, "names", "0.json"), JSON.stringify({ Sym: { firstBuild: "a", lastBuild: "b" } }));
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ format: 1, generation: "gen" }));
    return { dir, manifest: join(root, "rva-mirror.json") };
  }

  it("uploads all artifacts once, then skips them by raw-JSON hash", async () => {
    const h = await serve((_req, res) => res.writeHead(200).end());
    try {
      const { dir, manifest } = makeArtifacts(tempDir());
      const first = await pushRvaIndex({ ...CREDS, binary: "ntoskrnl.exe", arch: "x64", dir, manifestPath: manifest, endpoint: h.endpoint });
      expect(first).toMatchObject({ pushed: 3, skipped: 0, failed: 0 });
      expect(h.requests).toHaveLength(3);

      const parsed = JSON.parse(readFileSync(manifest, "utf-8")) as { pushed: Record<string, string> };
      expect(Object.keys(parsed.pushed)).toHaveLength(3);
      expect(parsed.pushed["index/rva/ntoskrnl.exe/x64/symbols/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json.gz"]).toHaveLength(64);

      const second = await pushRvaIndex({ ...CREDS, binary: "ntoskrnl.exe", arch: "x64", dir, manifestPath: manifest, endpoint: h.endpoint });
      expect(second).toMatchObject({ pushed: 0, skipped: 3, failed: 0 });
      expect(h.requests).toHaveLength(3);
    } finally {
      await h.close();
    }
  }, 20_000);

  it("a second binary's push does not prune the first binary's entries", async () => {
    // pushRvaIndex runs once per (binary, arch) against one shared manifest;
    // the prune step once deleted every key it had not just seen, so each
    // binary wiped the previous ones and every run re-uploaded everything
    const h = await serve((_req, res) => res.writeHead(200).end());
    try {
      const rootA = tempDir();
      const a = makeArtifacts(rootA);
      const rootB = tempDir();
      const b = makeArtifacts(rootB);

      const first = await pushRvaIndex({ ...CREDS, binary: "netio.sys", arch: "x64", dir: a.dir, manifestPath: a.manifest, endpoint: h.endpoint });
      expect(first.pushed).toBe(3);

      // binary B pushes against the SAME manifest file (one file per repo)
      const second = await pushRvaIndex({ ...CREDS, binary: "win32k.sys", arch: "x64", dir: b.dir, manifestPath: a.manifest, endpoint: h.endpoint });
      expect(second.pushed).toBe(3);

      const saved = JSON.parse(readFileSync(a.manifest, "utf8")) as { pushed: Record<string, string> };
      const keys = Object.keys(saved.pushed);
      expect(keys.filter((k) => k.startsWith("index/rva/netio.sys/"))).toHaveLength(3);
      expect(keys.filter((k) => k.startsWith("index/rva/win32k.sys/"))).toHaveLength(3);

      // and a re-run of A now skips everything (its entries survived)
      const third = await pushRvaIndex({ ...CREDS, binary: "netio.sys", arch: "x64", dir: a.dir, manifestPath: a.manifest, endpoint: h.endpoint });
      expect(third).toMatchObject({ pushed: 0, skipped: 3, failed: 0 });
    } finally {
      await h.close();
    }
  }, 20_000);

  it("does not record failed uploads, so the next run retries them", async () => {
    const failing = await serve((_req, res) => res.writeHead(403).end("denied"));
    const { dir, manifest } = makeArtifacts(tempDir());
    try {
      const first = await pushRvaIndex({ ...CREDS, binary: "ntoskrnl.exe", arch: "x64", dir, manifestPath: manifest, endpoint: failing.endpoint });
      expect(first).toMatchObject({ pushed: 0, failed: 3 });
      const parsed = JSON.parse(readFileSync(manifest, "utf-8")) as { pushed: Record<string, string> };
      expect(Object.keys(parsed.pushed)).toHaveLength(0);
    } finally {
      await failing.close();
    }

    const ok = await serve((_req, res) => res.writeHead(200).end());
    try {
      const retry = await pushRvaIndex({ ...CREDS, binary: "ntoskrnl.exe", arch: "x64", dir, manifestPath: manifest, endpoint: ok.endpoint });
      expect(retry).toMatchObject({ pushed: 3, failed: 0 });
      expect(existsSync(manifest)).toBe(true);
    } finally {
      await ok.close();
    }
  }, 20_000);
});
