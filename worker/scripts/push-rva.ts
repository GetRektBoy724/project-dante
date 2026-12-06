import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { bulkPut, type BulkPutJob } from "./r2-bulk.js";

/**
 * Delta-pushes the derived RVA index: one gzip'd object per symbol, the 16
 * name-index shards, and meta. Change detection hashes the RAW JSON — gzip
 * output is not stable across zlib builds, and only the payload matters.
 *
 * The manifest records only objects that were actually accepted, so a failed
 * upload is retried on the next run; objects whose manifest hash matches are
 * skipped without any R2 operation.
 */

export interface RvaMirror {
  pushed: Record<string, string>;
}

export interface PushRvaOptions {
  /** data/rva-index/<binary>/<arch> (derived artifacts). */
  dir: string;
  /** data/rva-mirror.json (committed delta state). */
  manifestPath: string;
  binary: string;
  arch: string;
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  concurrency?: number;
}

export interface PushRvaResult {
  pushed: number;
  skipped: number;
  failed: number;
}

export async function pushRvaIndex(opts: PushRvaOptions): Promise<PushRvaResult> {
  // all RVA objects are namespaced per binary/arch so two binaries never
  // collide on a truncated symbol-key hash or a name shard
  const keyPrefix = `index/rva/${opts.binary}/${opts.arch}`;
  const symbolsDir = join(opts.dir, "symbols");
  const namesDir = join(opts.dir, "names");
  const metaPath = join(opts.dir, "meta.json");
  if (!existsSync(metaPath) || !existsSync(symbolsDir) || !existsSync(namesDir)) {
    return { pushed: 0, skipped: 0, failed: 0 };
  }

  const manifest: RvaMirror = existsSync(opts.manifestPath)
    ? (JSON.parse(readFileSync(opts.manifestPath, "utf-8")) as RvaMirror)
    : { pushed: {} };

  const jobs: BulkPutJob[] = [];
  const hashes = new Map<string, string>();
  const seen = new Set<string>();
  let skipped = 0;

  const add = (key: string, body: Uint8Array, hash: string, gzip: boolean): void => {
    seen.add(key);
    if (manifest.pushed[key] === hash) {
      skipped++;
      return;
    }
    hashes.set(key, hash);
    jobs.push({
      key,
      body,
      contentType: "application/json",
      ...(gzip ? { contentEncoding: "gzip" } : {}),
    });
  };

  for (const file of readdirSync(symbolsDir)) {
    if (!file.endsWith(".json.gz")) continue;
    const bytes = readFileSync(join(symbolsDir, file));
    const raw = gunzipSync(bytes);
    add(`${keyPrefix}/symbols/${file}`, bytes, createHash("sha256").update(raw).digest("hex"), true);
  }
  for (const file of readdirSync(namesDir)) {
    if (!file.endsWith(".json")) continue;
    const raw = readFileSync(join(namesDir, file));
    add(`${keyPrefix}/names/${file}`, raw, createHash("sha256").update(raw).digest("hex"), false);
  }
  {
    const raw = readFileSync(metaPath);
    add(`${keyPrefix}/meta.json`, raw, createHash("sha256").update(raw).digest("hex"), false);
  }

  // drop manifest entries for objects no longer produced (renamed symbol set)
  for (const key of Object.keys(manifest.pushed)) {
    if (!seen.has(key)) delete manifest.pushed[key];
  }

  console.log(`push: RVA INDEX <- ${jobs.length} object(s) to upload, ${skipped} unchanged`);
  if (jobs.length === 0) {
    saveManifest(opts.manifestPath, manifest);
    return { pushed: 0, skipped, failed: 0 };
  }

  let done = 0;
  const result = await bulkPut(jobs, {
    endpoint: opts.endpoint,
    bucket: opts.bucket,
    accessKeyId: opts.accessKeyId,
    secretAccessKey: opts.secretAccessKey,
    concurrency: opts.concurrency,
    onPushed: (key) => {
      const hash = hashes.get(key);
      if (hash) manifest.pushed[key] = hash;
      done++;
      if (done % 1000 === 0) {
        saveManifest(opts.manifestPath, manifest);
        console.log(`push: RVA INDEX ${done}/${jobs.length}`);
      }
    },
  });
  saveManifest(opts.manifestPath, manifest);

  for (const f of result.failed) {
    console.error(`push: RVA object failed: ${f.key} — ${f.error}`);
  }
  return { pushed: result.pushed, skipped, failed: result.failed.length };
}

function saveManifest(path: string, manifest: RvaMirror): void {
  writeFileSync(path, JSON.stringify(manifest) + "\n");
}
