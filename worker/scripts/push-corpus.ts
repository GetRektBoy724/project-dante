import { forceIpv4IfRequested } from "../../ingestion/src/net/ipv4.js";
import { readFileSync, readdirSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { brotliDecompressSync } from "node:zlib";

/**
 * Pushes the corpus to the Worker's backing stores — DELTA-ONLY:
 *
 *   KV  INDEX  <- data/store/index.json (one write per run; the index
 *                changes whenever any build is added)
 *   R2  DUMPS  <- only bundles whose (buildHash) is NOT in the mirror
 *                manifest — data/r2-mirror.json, committed alongside the
 *                corpus so CI checkouts carry the mirror state
 *
 * Class A budget (R2 writes are the metered op): steady state is exactly
 * new-builds-per-cron + 1 KV write; re-running with no new builds performs
 * ZERO Class A operations. A hard cap (--max, default 50) is a circuit
 * breaker against runaway pushes; the deliberate full backfill passes
 * --max explicitly.
 *
 * R2 contract: JSON variant under dumps/<binary>/<arch>/<build>.json.
 * Usage: pnpm --filter @dante/worker exec tsx scripts/push-corpus.ts [--max N]
 */

const WORKER = join(import.meta.dirname, "..");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const MANIFEST = join(STORE, "r2-mirror.json");

interface MirrorManifest {
  /** key -> buildHash of every pushed object (survives CI via git) */
  pushed: Record<string, string>;
}

function sh(cmd: string): void {
  execSync(cmd, { cwd: WORKER, stdio: "inherit" });
}

function shQuiet(cmd: string): string {
  return execSync(cmd, { cwd: WORKER, stdio: "pipe" }).toString("utf-8");
}

function main(): void {
  const args = process.argv.slice(2);
  const maxIdx = args.indexOf("--max");
  const max = maxIdx >= 0 ? Number(args[maxIdx + 1] ?? 50) : 50;

  if (!existsSync(join(STORE, "index.json"))) {
    console.error("push: data/store missing — run the ingestion pipeline first");
    process.exit(1);
  }

  // login check (CI uses CLOUDFLARE_API_TOKEN; local uses wrangler OAuth)
  if (!process.env.CLOUDFLARE_API_TOKEN) {
    try {
      execSync("npx wrangler whoami", { stdio: "pipe", cwd: WORKER });
    } catch {
      console.error("push: not logged in — run `npx wrangler login` first");
      process.exit(1);
    }
  }

  const manifest: MirrorManifest = existsSync(MANIFEST)
    ? JSON.parse(readFileSync(MANIFEST, "utf-8"))
    : { pushed: {} };

  // 1. KV: the index (single write; content changes on any new build)
  const indexJson = readFileSync(join(STORE, "index.json"), "utf-8");
  const tmpIndex = "/tmp/dante-index.json";
  writeFileSync(tmpIndex, indexJson);
  sh(`npx wrangler kv key put index --binding INDEX --path ${tmpIndex} --remote`);
  rmSync(tmpIndex);
  console.log("push: KV INDEX <- store index (1 write)");

  // 2. R2: delta-only — bundles not yet in the manifest (by buildHash)
  const files: { key: string; path: string; hash: string }[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      } else if (entry.name.endsWith(".json.br")) {
        const key = `${prefix}${entry.name.replace(/\.json\.br$/, "")}.json`;
        // hash lives in the store index by buildnumber
        files.push({ key, path: join(dir, entry.name), hash: "" });
      }
    }
  };
  walk(join(STORE, "dumps"), "dumps/");

  // resolve buildHashes from the index
  const index = JSON.parse(indexJson) as {
    builds: Array<{ buildnumber: string; arch: string; binary: string; buildHash: string; file: string }>;
  };
  for (const f of files) {
    const idxEntry = index.builds.find(
      (b) => b.file === f.key.replace(/\.json$/, ".json.br"),
    );
    f.hash = idxEntry?.buildHash ?? "unknown";
  }

  const pending = files.filter(
    (f) => f.hash !== "unknown" && manifest.pushed[f.key] !== f.hash,
  );
  const skipped = files.length - pending.length;
  console.log(`push: ${pending.length} new/changed bundle(s), ${skipped} already mirrored (0 ops)`);

  if (pending.length > max) {
    console.error(
      `push: REFUSING — ${pending.length} pending exceeds the --max ${max} circuit breaker. ` +
        `If this is the deliberate full backfill, re-run with --max ${pending.length}.`,
    );
    process.exit(1);
  }

  let n = 0;
  for (const f of pending) {
    const json = brotliDecompressSync(readFileSync(f.path)).toString("utf-8");
    const tmp = `/tmp/dante-r2-${n}.json`;
    writeFileSync(tmp, json);
    sh(`npx wrangler r2 object put project-dante-dumps/${f.key} --file ${tmp} --content-type application/json --remote`);
    rmSync(tmp);
    manifest.pushed[f.key] = f.hash;
    n++;
  }
  console.log(`push: R2 DUMPS <- ${n} bundle(s) (${skipped} skipped, 0 Class A ops)`);

  // 3. persist the manifest so the next run's delta starts from here
  mkdirSync(STORE, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  console.log("push: mirror manifest updated (data/r2-mirror.json)");
  void shQuiet;
}

main();
