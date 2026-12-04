import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync, gzipSync } from "node:zlib";
import {
  NAME_SHARD_COUNT,
  RVA_INDEX_FORMAT,
  type RvaMeta,
  type StableMetrics,
  compareVersions,
  parseVersion,
  markAbsent,
  newAccumulator,
  observe,
  seal,
  shardOf,
  symbolKeyFromDigest,
  toHistory,
  type RunAccumulator,
} from "@dante/shared";

/**
 * Builds the per-symbol cross-build RVA index from the committed corpus.
 *
 * Always a full pass: the corpus walk is ~1–2 minutes, so incremental
 * bookkeeping (covered.json) would add edge cases to save nothing. The
 * output is a pure, deterministic function of data/store — CI re-derives it
 * every run and delta-pushes only the objects whose raw JSON changed.
 *
 * Output (data/rva-index/):
 *   symbols/<key>.json.gz   one per symbol; key = 16 bytes of SHA-256(name)
 *   names/<n>.json          16 name-index shards: name -> {firstBuild,lastBuild}
 *   meta.json               generation, counts, derived stability metrics
 *
 * Runs cover PRESENT builds only, key on RVA alone (section is run-start
 * metadata), never merge across an absence gap, and embed full (build, UBR)
 * boundaries so a mid-order backfill never re-indexes history.
 *
 * Usage: tsx scripts/build-rva-index.ts
 */

const ROOT = join(import.meta.dirname, "..", "..");
const STORE = join(ROOT, "data", "store");
const OUT = join(ROOT, "data", "rva-index");
const BINARY = "ntoskrnl.exe";
const ARCH = "x64";

interface DumpSymbols {
  symbols?: Array<{ name: string; rva: number; section: string | number }>;
}

function loadDump(version: string): DumpSymbols {
  const p = join(STORE, "dumps", BINARY, ARCH, `${version}.json.br`);
  if (!existsSync(p)) {
    console.error(`[rva-index] missing bundle for ${version}; treating as empty`);
    return { symbols: [] };
  }
  return JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8")) as DumpSymbols;
}

function main(): void {
  const index = JSON.parse(readFileSync(join(STORE, "index.json"), "utf-8")) as {
    updated: string;
    builds: Array<{ buildnumber: string }>;
  };
  const builds = index.builds
    .map((b) => b.buildnumber)
    .sort((a, b) => compareVersions(a, b));
  const generation = index.updated;
  console.log(`[rva-index] ${builds.length} builds, generation ${generation}`);

  // ---- walk the corpus, accumulating one run history per symbol ----------
  const names: string[] = [];
  const accs: RunAccumulator[] = [];
  const byName = new Map<string, number>();
  const sectionIds = new Map<string | number, number>();
  const sections: Array<string | number> = [];
  const secId = (s: string | number): number => {
    let id = sectionIds.get(s);
    if (id === undefined) {
      id = sections.length;
      sectionIds.set(s, id);
      sections.push(s);
    }
    return id;
  };

  const t0 = Date.now();
  for (let bi = 0; bi < builds.length; bi++) {
    const dump = loadDump(builds[bi]!);
    for (const s of dump.symbols ?? []) {
      let si = byName.get(s.name);
      if (si === undefined) {
        si = names.length;
        byName.set(s.name, si);
        names.push(s.name);
        accs.push(newAccumulator());
      }
      observe(accs[si]!, bi, s.rva, secId(s.section));
    }
    // anything not seen in this build is absent here; markAbsent is
    // idempotent while a symbol stays absent
    for (let si = 0; si < accs.length; si++) {
      const a = accs[si]!;
      if (a.touched !== bi) markAbsent(a, bi);
    }
    if ((bi + 1) % 100 === 0 || bi === builds.length - 1) {
      console.error(
        `[rva-index]   ${bi + 1}/${builds.length} builds · ${names.length} symbols · ` +
          `${((Date.now() - t0) / 1000).toFixed(0)}s`,
      );
    }
  }
  const lastIndex = builds.length - 1;
  for (const a of accs) seal(a, lastIndex);
  const walkMs = Date.now() - t0;

  // ---- emit per-symbol objects, name shards, meta ------------------------
  const t1 = Date.now();
  rmSync(OUT, { recursive: true, force: true });
  const outSymbols = join(OUT, "symbols");
  const outNames = join(OUT, "names");
  mkdirSync(outSymbols, { recursive: true });
  mkdirSync(outNames, { recursive: true });

  const stable: StableMetrics = {
    rvaConstantWhereverPresent: 0,
    onePresentRun: 0,
    rvaConstantSinglePresenceInterval: 0,
    constantFromFirstAppearance: 0,
    presentInAllBuildsAndConstant: 0,
  };
  const firstBuild = builds[0]!;
  const lastBuild = builds[lastIndex]!;
  let runTotal = 0;
  let emitted = 0;

  const nameShards: Array<Record<string, { firstBuild: string; lastBuild: string }>> = Array.from(
    { length: NAME_SHARD_COUNT },
    () => ({}),
  );

  for (let si = 0; si < names.length; si++) {
    const name = names[si]!;
    const history = toHistory(accs[si]!, builds, sections, name, generation);
    if (history.r.length === 0) continue;

    const json = JSON.stringify(history);
    const digest = createHash("sha256").update(name).digest();
    writeFileSync(join(outSymbols, `${symbolKeyFromDigest(digest)}.json.gz`), gzipSync(Buffer.from(json)));
    emitted++;
    runTotal += history.r.length;

    const first = history.p[0]!;
    const last = history.p[history.p.length - 1]!;
    nameShards[shardOf(name)]![name] = { firstBuild: first.from, lastBuild: last.to };

    // derived metrics — each definition is attached in meta.json
    const constant = history.r.every((r) => r.rva === history.r[0]!.rva);
    if (constant) {
      stable.rvaConstantWhereverPresent++;
      if (history.p.length === 1) {
        stable.rvaConstantSinglePresenceInterval++;
        if (first.from === firstBuild && last.to === lastBuild) {
          stable.presentInAllBuildsAndConstant++;
        }
      }
    }
    if (history.r.length === 1) {
      stable.onePresentRun++;
      if (last.to === lastBuild) stable.constantFromFirstAppearance++;
    }
  }

  // canonical shard bytes: keys sorted, one entry per line-free object
  for (let n = 0; n < NAME_SHARD_COUNT; n++) {
    const shard = nameShards[n]!;
    const sorted = Object.fromEntries(
      Object.entries(shard).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    writeFileSync(join(outNames, `${n}.json`), JSON.stringify(sorted) + "\n");
  }

  const lineMap = new Map<number, number>();
  for (const label of builds) {
    const v = parseVersion(label);
    if (!v) continue;
    lineMap.set(v.build, Math.max(lineMap.get(v.build) ?? 0, v.ubr));
  }
  const lines = [...lineMap.entries()]
    .map(([build, maxUbr]) => ({ build, maxUbr }))
    .sort((a, b) => a.build - b.build);

  const meta: RvaMeta = {
    format: RVA_INDEX_FORMAT,
    generation,
    binary: BINARY,
    arch: ARCH,
    builds: builds.length,
    symbols: emitted,
    runs: runTotal,
    stable,
    lines,
    buildLabels: builds,
  };
  writeFileSync(join(OUT, "meta.json"), JSON.stringify(meta, null, 1) + "\n");

  const emitMs = Date.now() - t1;
  console.log(
    `[rva-index] ${emitted} symbol object(s), ${runTotal} run(s), ${NAME_SHARD_COUNT} name shard(s) — ` +
      `walk ${(walkMs / 1000).toFixed(0)}s, emit ${(emitMs / 1000).toFixed(0)}s`,
  );
  console.log(`[rva-index] stable metrics: ${JSON.stringify(stable)}`);
}

main();
