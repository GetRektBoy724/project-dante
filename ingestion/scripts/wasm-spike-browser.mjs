import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

/**
 * Browser-side measurement for the WASM gate spike: the same decode the Node
 * harness runs, inside real Chromium, with the same imports and ABI. Serves
 * the built module and the cached PDBs over a loopback HTTP server so the page
 * fetches them like the site will; timings start once the bytes are in hand.
 *
 * Usage: node ingestion/scripts/wasm-spike-browser.mjs
 * Needs playwright-core (repo root devDependency) and a local Chromium; the
 * browser is located via PLAYWRIGHT_CHROMIUM or the usual install paths.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const require = createRequire(join(ROOT, "package.json"));
const WASM = join(ROOT, "site", "public", "wasm", "dante-pdb.wasm");
const CACHE = join(ROOT, "data", "pdb-cache");
const FILES = ["ddcf616cc7fc.pdb", "182020eb464a.pdb", "abf685432502.pdb"];
const REPEATS = 5;

const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

function findBrowser() {
  return CHROME_CANDIDATES.find((p) => typeof p === "string" && existsSync(p));
}

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/wasm/dante-pdb.wasm") {
      res.setHeader("content-type", "application/wasm");
      res.end(readFileSync(WASM));
      return;
    }
    if (url.pathname === "/") {
      res.setHeader("content-type", "text/html");
      res.end("<!doctype html><title>dante wasm spike</title>");
      return;
    }
    const file = url.pathname.replace(/^\/pdb\//, "");
    if (/^[0-9a-f]{12}\.pdb$/.test(file) && existsSync(join(CACHE, file))) {
      res.setHeader("content-type", "application/octet-stream");
      res.end(readFileSync(join(CACHE, file)));
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("no listen address");
      resolve({ origin: `http://127.0.0.1:${addr.port}`, close: () => server.close() });
    });
  });
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) {
    console.error("wasm-spike-browser: no Chromium found (set PLAYWRIGHT_CHROMIUM)");
    process.exit(2);
  }
  const { chromium } = require("playwright-core");
  const server = await serve();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.origin);
    const result = await page.evaluate(
      async ({ files, repeats }) => {
        let onFirst = () => undefined;
        const mod = await WebAssembly.compileStreaming(fetch("/wasm/dante-pdb.wasm"));
        const instance = new WebAssembly.Instance(mod, {
          env: { dante_progress: (stage) => { if (stage === 0) onFirst(); } },
        });
        const memoryOf = () => instance.exports.memory;
        const copyBytes = () => instance.exports.dante_copy_bytes();
        const e = instance.exports;
        const rows = [];
        for (const file of files) {
          const bytes = new Uint8Array(await (await fetch(`/pdb/${file}`)).arrayBuffer());
          const first = [];
          const types = [];
          const full = [];
          let mem = 0;
          let copied = 0;
          let records = 0;
          for (let run = 0; run < repeats; run++) {
            const ptr = e.dante_alloc(bytes.length);
            while (memoryOf().buffer.byteLength < ptr + bytes.length) memoryOf().grow(8);
            new Uint8Array(memoryOf().buffer, ptr, bytes.length).set(bytes);
            let firstType = Number.NaN;
            const t0 = performance.now();
            onFirst = () => { firstType = performance.now() - t0; };
            const copy0 = copyBytes();
            const tp = e.dante_decode_types(ptr, bytes.length);
            const typesMs = performance.now() - t0;
            records = JSON.parse(
              new TextDecoder().decode(new Uint8Array(memoryOf().buffer, tp, e.dante_last_len(0, 0))),
            ).records.length;
            e.dante_decode_publics(ptr, bytes.length);
            const fullMs = performance.now() - t0;
            copied = copyBytes() - copy0;
            e.dante_free(ptr, bytes.length);
            mem = Math.max(mem, memoryOf().buffer.byteLength);
            first.push(firstType);
            types.push(typesMs);
            full.push(fullMs);
          }
          rows.push({ file, bytes: bytes.length, records, first, types, full, mem, copied });
        }
        return rows;
      },
      { files: FILES, repeats: REPEATS },
    );
    console.log(`browser: ${await browser.version()}`);
    console.log("| file | bytes | records | first type ms (median) | all types ms (median) | full ms (median) | mem B | copy B |");
    console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const r of result) {
      console.log(
        `| ${r.file} | ${r.bytes.toLocaleString("en-US")} | ${r.records.toLocaleString("en-US")} | ${median(r.first).toFixed(1)} | ${median(r.types).toFixed(1)} | ${median(r.full).toFixed(1)} | ${r.mem.toLocaleString("en-US")} | ${r.copied.toLocaleString("en-US")} |`,
      );
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
