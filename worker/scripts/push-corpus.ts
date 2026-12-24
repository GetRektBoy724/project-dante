import { forceIpv4IfRequested } from "../../ingestion/src/net/ipv4.js";
import { readFileSync, readdirSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { shardOf } from "@dante/shared";
import { pushRvaIndex } from "./push-rva.js";
import { bulkPut, bulkDelete, type BulkPutJob } from "./r2-bulk.js";
import { resolveR2S3Credentials } from "./r2-creds.js";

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
 * R2 contract: dumps/<binary>/<arch>/<build>.json.br — the store's brotli
 * bytes exactly as written, for every binary. The rederive of the nt
 * corpus (renderer v4) churns every bundle hash anyway, which is when the
 * legacy identity-JSON nt keys (.json, no .br) were replaced; the worker's
 * /dump streams the bytes raw with Content-Encoding: br and its in-worker
 * consumers decode via the pure-JS brotli decoder.
 *
 * Timelines are mirrored as SHARDED bundles (timelines/<binary>/<arch>/<n>.json,
 * n = hash(type) % 16). One object per type would be 2,270 writes per run;
 * one object for everything would be tens of MB to parse per request. A shard
 * is ~100 KB and one read.
 * Usage: pnpm --filter @dante/worker exec tsx scripts/push-corpus.ts [--max N]
 */

const WORKER = join(import.meta.dirname, "..");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const MANIFEST = join(STORE, "r2-mirror.json");

interface MirrorManifest {
  /** key -> buildHash of every pushed object (survives CI via git) */
  pushed: Record<string, string>;
}

/**
 * Runs a wrangler command, retrying transient failures. A single 502 from
 * the Cloudflare API used to abort a thousand-object mirror with no
 * progress kept; uploads are idempotent (same key, same bytes), so a retry
 * costs nothing but time.
 */
function sh(cmd: string, attempts = 4): void {
  for (let attempt = 1; ; attempt++) {
    try {
      execSync(cmd, { cwd: WORKER, stdio: "inherit" });
      return;
    } catch (e) {
      if (attempt >= attempts) throw e;
      const wait = 2_000 * 2 ** (attempt - 1);
      console.warn(`push: retry ${attempt}/${attempts - 1} in ${wait}ms`);
      execSync(`sleep ${wait / 1000}`);
    }
  }
}

function saveManifest(manifest: MirrorManifest): void {
  mkdirSync(STORE, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
}

function shQuiet(cmd: string): string {
  return execSync(cmd, { cwd: WORKER, stdio: "pipe" }).toString("utf-8");
}

async function main(): Promise<void> {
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

  const store = JSON.parse(readFileSync(join(STORE, "index.json"), "utf-8")) as {
    format: number;
    updated: string;
    builds: unknown[];
    types: Record<string, Record<string, string[]>>;
  };

  // 1. R2: the reverse type index, sharded like the timelines so a lookup
  //    decodes one shard instead of the whole map
  {
    const shards: Record<number, Record<string, Record<string, string[]>>> = {};
    for (const [name, locations] of Object.entries(store.types)) {
      const n = shardOf(name);
      (shards[n] ??= {})[name] = locations;
    }
    const typeJobs: BulkPutJob[] = [];
    const typeHashes: Array<{ key: string; hash: string }> = [];
    for (const [n, body] of Object.entries(shards)) {
      const key = `index/types/${n}.json`;
      const json = JSON.stringify(body);
      const hash = createHash("sha256").update(json).digest("hex");
      if (manifest.pushed[key] === hash) continue;
      typeJobs.push({ key, body: new TextEncoder().encode(json), contentType: "application/json" });
      typeHashes.push({ key, hash });
    }
    if (typeJobs.length > 0) {
      const typeCreds = await resolveR2S3Credentials();
      if (!typeCreds) throw new Error("type-index push needs R2 S3 credentials (CLOUDFLARE_API_TOKEN derivation failed)");
      const r = await bulkPut(typeJobs, { ...typeCreds, bucket: "project-dante-dumps" });
      for (const f of r.failed) console.error(`push: type shard failed: ${f.key} — ${f.error}`);
      if (r.failed.length > 0) throw new Error(`${r.failed.length} type shard(s) failed to upload`);
      for (const { key, hash } of typeHashes) manifest.pushed[key] = hash;
    }
    console.log(`push: R2 TYPE INDEX <- ${typeJobs.length} shard(s) of ${Object.keys(shards).length}`);
  }

  // 2. R2: delta-only — bundles not yet in the manifest (by buildHash)
  const files: { key: string; path: string; hash: string }[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      } else if (entry.name.endsWith(".json.br")) {
        files.push({ key: `${prefix}${entry.name}`, path: join(dir, entry.name), hash: "" });
      }
    }
  };
  walk(join(STORE, "dumps"), "dumps/");

  // resolve buildHashes from the index
  const index = JSON.parse(readFileSync(join(STORE, "index.json"), "utf-8")) as {
    builds: Array<{ buildnumber: string; arch: string; binary: string; buildHash: string; file: string }>;
  };
  for (const f of files) {
    const idxEntry = index.builds.find(
      // the index `file` is the STORE path (always .json.br on disk);
      // the R2 key varies by the hybrid contract above
      (b) => b.file === f.key.replace(/\.json(\.br)?$/, ".json.br"),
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

  // the store's brotli bytes go to R2 as-is — no decompression round-trip.
  // Bulk S3 API, not per-file wrangler spawns: a process per bundle made a
  // catch-up re-mirror (2,400+ bundles) spend ~80 minutes in Node/wrangler
  // startup alone; the same upload takes minutes at bounded concurrency.
  const dumpCreds = await resolveR2S3Credentials();
  if (!dumpCreds) throw new Error("dump push needs R2 S3 credentials (CLOUDFLARE_API_TOKEN derivation failed)");
  const dumpJobs: BulkPutJob[] = pending.map((f) => ({
    key: f.key,
    body: new Uint8Array(readFileSync(f.path)),
    contentType: "application/octet-stream",
  }));
  const dumpResult = await bulkPut(dumpJobs, {
    ...dumpCreds,
    bucket: "project-dante-dumps",
    // progress: a run that dies mid-mirror keeps what it pushed
    onPushed: (key) => {
      const f = pending.find((x) => x.key === key)!;
      manifest.pushed[key] = f.hash;
      saveManifest(manifest);
    },
  });
  for (const f of dumpResult.failed) console.error(`push: dump failed: ${f.key} — ${f.error}`);
  if (dumpResult.failed.length > 0) throw new Error(`${dumpResult.failed.length} bundle(s) failed to upload`);
  saveManifest(manifest);
  console.log(`push: R2 DUMPS <- ${dumpResult.pushed} bundle(s) (${skipped} skipped, 0 Class A ops)`);

  // 2b. retire legacy identity-JSON nt keys: for every build whose .json.br
  //     object is confirmed in the manifest, the pre-unification `.json`
  //     object (the old ~6MB identity mirror) is dead weight. Idempotent —
  //     deleting a key that is already gone is not an error.
  const legacy = Object.keys(manifest.pushed)
    .filter((k) => k.endsWith(".json.br") && k.startsWith("dumps/ntoskrnl.exe/"))
    .map((k) => k.replace(/\.json\.br$/, ".json"));
  if (legacy.length > 0 && existsSync(join(STORE, "index.json"))) {
    const creds = await resolveR2S3Credentials();
    if (creds) {
      const r = await bulkDelete(legacy, { ...creds, bucket: "project-dante-dumps" });
      console.log(`push: R2 LEGACY KEYS <- ${r.deleted} deleted, ${r.failed.length} failed`);
      for (const f of r.failed) console.error(`push: legacy delete failed: ${f.key} — ${f.error}`);
    } else {
      console.warn("push: legacy .json key cleanup skipped (no R2 S3 credentials)");
    }
  }

  // 3. timelines: sharded bundles from data/timelines (per-type files stay
  //    in git for visibility; these shards are what the worker reads)
  const TL = join(WORKER, "..", "data", "timelines");
  if (existsSync(TL)) {
    // One bucket per (binary, arch, shard): a flat shard-number map made the
    // arches overwrite each other's labels and merge their types into one
    // shard, so the second arch's timeline tree never reached R2 intact.
    const shards = new Map<string, { binary: string; arch: string; types: Record<string, unknown> }>();
    const walkTypes = (dir: string, binary: string, arch: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          walkTypes(join(dir, entry.name), binary, entry.name);
          continue;
        }
        if (!entry.name.endsWith(".json") || entry.name === "covered.json") continue;
        const name = entry.name.replace(/\.json$/, "");
        const s2 = shardOf(name);
        const bucketKey = `${binary}/${arch}/${s2}`;
        let bucket = shards.get(bucketKey);
        if (!bucket) {
          bucket = { binary, arch, types: {} as Record<string, unknown> };
          shards.set(bucketKey, bucket);
        }
        bucket.types[name] = JSON.parse(readFileSync(join(dir, entry.name), "utf-8"));
      }
    };
    for (const binary of readdirSync(TL, { withFileTypes: true })) {
      if (!binary.isDirectory()) continue;
      for (const arch of readdirSync(join(TL, binary.name), { withFileTypes: true })) {
        if (!arch.isDirectory()) continue;
        walkTypes(join(TL, binary.name, arch.name), binary.name, arch.name);
      }
    }

    const tlJobs: BulkPutJob[] = [];
    const tlHashes: Array<{ key: string; hash: string }> = [];
    for (const [bk, body] of shards) {
      const key = `timelines/${bk}.json`;
      const json = JSON.stringify(body);
      const hash = createHash("sha256").update(json).digest("hex");
      if (manifest.pushed[key] === hash) continue;
      tlJobs.push({ key, body: new TextEncoder().encode(json), contentType: "application/json" });
      tlHashes.push({ key, hash });
    }
    if (tlJobs.length > 0) {
      const tlCreds = await resolveR2S3Credentials();
      if (!tlCreds) throw new Error("timeline push needs R2 S3 credentials (CLOUDFLARE_API_TOKEN derivation failed)");
      const r = await bulkPut(tlJobs, { ...tlCreds, bucket: "project-dante-dumps" });
      for (const f of r.failed) console.error(`push: timeline shard failed: ${f.key} — ${f.error}`);
      if (r.failed.length > 0) throw new Error(`${r.failed.length} timeline shard(s) failed to upload`);
      for (const { key, hash } of tlHashes) manifest.pushed[key] = hash;
    }
    console.log(`push: R2 TIMELINES <- ${tlJobs.length} shard(s) of ${shards.size}`);
  }

  // 4. RVA index: per-symbol objects derived by build-rva-index, per binary
  //    (data/rva-index/<binary>/<arch>). Bulk S3 API — wrangler is a process
  //    per object, and ~79k objects would not fit the job limit. A large
  //    first delta is the deliberate backfill.
  const RVA = join(WORKER, "..", "data", "rva-index");
  if (existsSync(RVA)) {
    const creds = await resolveR2S3Credentials();
    if (!creds) {
      console.warn(
        "push: RVA index present but no R2 S3 credentials — skipped " +
          "(CLOUDFLARE_API_TOKEN derivation failed; or set R2_ACCESS_KEY_ID, " +
          "R2_SECRET_ACCESS_KEY, R2_ENDPOINT)",
      );
    } else {
      let rvaPushed = 0;
      let rvaSkipped = 0;
      let rvaFailed = 0;
      for (const binary of readdirSync(RVA, { withFileTypes: true })) {
        if (!binary.isDirectory()) continue;
        for (const arch of readdirSync(join(RVA, binary.name), { withFileTypes: true })) {
          if (!arch.isDirectory()) continue;
          const dir = join(RVA, binary.name, arch.name);
          if (!existsSync(join(dir, "meta.json"))) continue;
          const r = await pushRvaIndex({
            dir,
            manifestPath: join(WORKER, "..", "data", "rva-mirror.json"),
            binary: binary.name,
            arch: arch.name,
            ...creds,
            bucket: "project-dante-dumps",
          });
          rvaPushed += r.pushed;
          rvaSkipped += r.skipped;
          rvaFailed += r.failed;
        }
      }
      console.log(`push: RVA INDEX <- ${rvaPushed} uploaded, ${rvaSkipped} unchanged, ${rvaFailed} failed`);

      // R2 now holds this corpus's RVA index: record the generation so the
      // next run's builder can skip an unchanged rebuild. Written HERE, never
      // by the builder — a generation is only true once its artifacts are on
      // the mirror (a local build that never pushed must not teach CI to skip).
      if (rvaFailed === 0 && rvaPushed + rvaSkipped > 0) {
        const gen = JSON.parse(
          readFileSync(join(RVA, "ntoskrnl.exe", "x64", "meta.json"), "utf-8"),
        ) as { generation?: string };
        if (gen.generation != null) {
          writeFileSync(join(STORE, "..", "rva-generation.txt"), gen.generation + "\n");
          console.log(`push: RVA generation ${gen.generation} recorded`);
        }
      }

      // stale v1 keys the worker no longer reads; leaving them would cost
      // storage forever. Missing objects are fine — the cleanup is idempotent.
      for (const legacy of ["meta.json", ...Array.from({ length: 16 }, (_, n) => `names/${n}.json`)]) {
        try {
          shQuiet(`npx wrangler r2 object delete project-dante-dumps/index/rva/${legacy} --force --remote`);
        } catch { /* already gone */ }
      }
    }
  }

  // 5. KV INDEX LAST: the single commit point. Every R2 object the new build
  //    list references is already in place, so no reader sees a build whose
  //    data is missing. The value stays lean — the reverse type index passed
  //    KV's 25MiB cap at the full corpus and lives in R2 shards above.
  const lean = { format: store.format, updated: store.updated, builds: store.builds };
  const tmpIndex = "/tmp/dante-index.json";
  writeFileSync(tmpIndex, JSON.stringify(lean));
  sh(`npx wrangler kv key put index --binding INDEX --path ${tmpIndex} --remote`);
  rmSync(tmpIndex);
  console.log(`push: KV INDEX <- ${store.builds.length} builds (1 write)`);

  // 5b. corpus log — derived from the store index's git history; the build
  //     (ingestion/scripts/build-corpus-log.ts) runs in CI before the push
  const logPath = join(STORE, "corpus-log.json");
  if (existsSync(logPath)) {
    const tmpLog = "/tmp/dante-corpus-log.json";
    writeFileSync(tmpLog, readFileSync(logPath, "utf-8"));
    sh(`npx wrangler kv key put corpus-log --binding INDEX --path ${tmpLog} --remote`);
    rmSync(tmpLog);
    console.log("push: KV CORPUS LOG <- corpus-log.json (1 write)");
  } else {
    console.warn("push: no corpus-log.json — run the corpus-log builder before pushing");
  }

  // 6. persist the manifest so the next run's delta starts from here
  saveManifest(manifest);
  console.log("push: mirror manifest updated (data/r2-mirror.json)");
  void shQuiet;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
