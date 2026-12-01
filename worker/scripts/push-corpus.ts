import { readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { brotliDecompressSync } from "node:zlib";

/**
 * Pushes the corpus to the Worker's backing stores:
 *   KV  INDEX  <- data/store/index.json (the hot, small index)
 *   R2  DUMPS  <- data/store/dumps/**.json.br as the JSON variant under
 *                 dumps/<binary>/<arch>/<build>.json (the worker's v1
 *                 contract: Workers lack native brotli decompression, so R2
 *                 stores JSON; the brotli files remain the storage format
 *                 for the repo/CDN path)
 *
 * Usage: npx tsx scripts/push-corpus.ts   (run from worker/)
 * Requires: wrangler login already done (checked via whoami).
 */

const WORKER = join(import.meta.dirname, "..");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");

function sh(cmd: string, input?: string): void {
  execSync(cmd, {
    cwd: WORKER,
    stdio: input ? ["pipe", "inherit", "inherit"] : "inherit",
    ...(input ? { input } : {}),
  });
}

function walk(dir: string, prefix: string, files: { key: string; path: string }[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      walk(join(dir, entry.name), `${prefix}${entry.name}/`, files);
    } else if (entry.name.endsWith(".json.br")) {
      files.push({
        key: `${prefix}${entry.name.replace(/\.json\.br$/, "")}.json`,
        path: join(dir, entry.name),
      });
    }
  }
}

function main(): void {
  try {
    execSync("npx wrangler whoami", { stdio: "pipe", cwd: WORKER });
  } catch {
    console.error("push: not logged in — run `npx wrangler login` first");
    process.exit(1);
  }

  // 1. KV: the index
  const indexJson = readFileSync(join(STORE, "index.json"), "utf-8");
  const tmpIndex = "/tmp/dante-index.json";
  writeFileSync(tmpIndex, indexJson);
  sh(`npx wrangler kv key put index --binding INDEX --path ${tmpIndex} --remote`);
  rmSync(tmpIndex);
  console.log("push: KV INDEX <- store index");

  // 2. R2: every bundle, decompressed to the JSON variant
  const files: { key: string; path: string }[] = [];
  walk(join(STORE, "dumps"), "dumps/", files);
  let n = 0;
  for (const f of files) {
    const json = brotliDecompressSync(readFileSync(f.path)).toString("utf-8");
    const tmp = `/tmp/dante-r2-${n}.json`;
    writeFileSync(tmp, json);
    sh(`npx wrangler r2 object put project-dante-dumps/${f.key} --file ${tmp} --content-type application/json --remote`);
    rmSync(tmp);
    n++;
    if (n % 5 === 0) console.log(`push: ${n}/${files.length} bundles...`);
  }
  console.log(`push: R2 DUMPS <- ${n} JSON bundles`);
  console.log("\npush: DONE — verify with the worker's /builds route");
}

main();
