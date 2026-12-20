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
 * Builds the per-symbol cross-build RVA index from the committed corpus, for
 * every binary in the store (the multi-binary expansion: buildnumber spaces
 * are per-binary, so runs never merge across binaries).
 *
 * Always a full pass: the corpus walk is ~1–2 minutes, so incremental
 * bookkeeping (covered.json) would add edge cases to save nothing. The
 * output is a pure, deterministic function of data/store — CI re-derives it
 * every run and delta-pushes only the objects whose raw JSON changed.
 *
 * Output (data/rva-index/<binary>/<arch>/):
 *   symbols/<key>.json.gz   one per symbol; key = 16 bytes of SHA-256(name)
 *   names/<n>.json          16 name-index shards: name -> {firstBuild,lastBuild}
 *   meta.json               generation, counts, derived stability metrics
 *
 * Runs cover PRESENT builds only, key on RVA alone (section is run-start
 * metadata), never merge across an absence gap, and embed full (build, UBR)
 * boundaries so a mid-order backfill never re-indexes history.
 *
 * Usage: tsx scripts/build-rva-index.ts [--binary netio.sys] [--force]
 *
 * An unchanged corpus (generation = hash of the build list + buildHashes,
 * identical to the last full build) skips the walk entirely — the output
 * would be byte-identical, and the mirror would push nothing anyway.
 * --force rebuilds regardless; --binary runs never skip (a scoped run
 * under a changed corpus would still write the whole-corpus generation).
 */

const ROOT = join(import.meta.dirname, "..", "..");
const STORE = join(ROOT, "data", "store");
const OUT = join(ROOT, "data", "rva-index");
const GENERATION_FILE = join(ROOT, "data", "rva-generation.txt");

const binaryArgIdx = process.argv.indexOf("--binary");
const onlyBinary = binaryArgIdx >= 0 ? process.argv[binaryArgIdx + 1] : undefined;
const force = process.argv.includes("--force");

interface DumpSymbols {
  symbols?: Array<{ name: string; rva: number; section: string | number }>;
}

function buildBinary(
  binary: string, arch: string, versions: string[], generation: string,
): void {
  const outDir = join(OUT, binary, arch);
  const loadDump = (version: string): DumpSymbols => {
    const p = join(STORE, "dumps", binary, arch, `${version}.json.br`);
    if (!existsSync(p)) {
      console.error(`[rva-index ${binary}] missing bundle for ${version}; treating as empty`);
      return { symbols: [] };
    }
    return JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8")) as DumpSymbols;
  };

  const builds = versions.slice().sort(compareVersions);
  console.log(`[rva-index ${binary}] ${builds.length} builds, generation ${generation}`);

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
        `[rva-index ${binary}]   ${bi + 1}/${builds.length} builds · ${names.length} symbols · ` +
          `${((Date.now() - t0) / 1000).toFixed(0)}s`,
      );
    }
  }
  const lastIndex = builds.length - 1;
  for (const a of accs) seal(a, lastIndex);
  const walkMs = Date.now() - t0;

  // ---- emit per-symbol objects, name shards, meta ------------------------
  const t1 = Date.now();
  rmSync(outDir, { recursive: true, force: true });
  const outSymbols = join(outDir, "symbols");
  const outNames = join(outDir, "names");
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
    binary,
    arch,
    builds: builds.length,
    symbols: emitted,
    runs: runTotal,
    stable,
    lines,
    buildLabels: builds,
  };
  writeFileSync(join(outDir, "meta.json"), JSON.stringify(meta, null, 1) + "\n");

  const emitMs = Date.now() - t1;
  console.log(
    `[rva-index ${binary}] ${emitted} symbol object(s), ${runTotal} run(s), ${NAME_SHARD_COUNT} name shard(s) — ` +
      `walk ${(walkMs / 1000).toFixed(0)}s, emit ${(emitMs / 1000).toFixed(0)}s`,
  );
  console.log(`[rva-index ${binary}] stable metrics: ${JSON.stringify(stable)}`);
}

function main(): void {
  const index = JSON.parse(readFileSync(join(STORE, "index.json"), "utf-8")) as {
    updated: string;
    builds: Array<{ buildnumber: string; binary: string; arch: string; buildHash: string }>;
  };
  // Corpus identity, not a wall clock: the store index re-stamps `updated`
  // on every save (even a no-op ingest), and every symbol object embeds the
  // generation — a timestamp here re-hashes ~90k objects as changed and the
  // mirror re-uploads the whole index every run. The build list's hash
  // changes only when a build is added or re-derived, so unchanged corpora
  // produce byte-identical objects and the pusher's manifest skips them.
  // The index format rides in the hash: a format bump invalidates the skip.
  const generation = createHash("sha256")
    .update(
      `${RVA_INDEX_FORMAT}\n` +
      index.builds.map((b) => `${b.binary}/${b.arch}/${b.buildnumber}/${b.buildHash}`).join("\n"),
    )
    .digest("hex")
    .slice(0, 16);

  // Unchanged corpus: the output would be byte-identical to the committed
  // generation's, so skip the walk. Full-corpus runs only — a --binary run
  // leaves the generation file alone, since its output covers a subset.
  if (!onlyBinary && !force) {
    const last = existsSync(GENERATION_FILE)
      ? readFileSync(GENERATION_FILE, "utf-8").trim()
      : "";
    if (last === generation) {
      console.log(
        `[rva-index] corpus unchanged since the last build (generation ${generation}) — skipping`,
      );
      return;
    }
  }

  const targets = new Map<string, { binary: string; arch: string; versions: string[] }>();
  for (const b of index.builds) {
    if (onlyBinary && b.binary !== onlyBinary) continue;
    const k = `${b.binary}/${b.arch}`;
    let t = targets.get(k);
    if (!t) {
      t = { binary: b.binary, arch: b.arch, versions: [] };
      targets.set(k, t);
    }
    t.versions.push(b.buildnumber);
  }

  if (targets.size === 0) {
    console.log(`[rva-index] no builds for ${onlyBinary ?? "(none)"}`);
    return;
  }
  for (const t of targets.values()) {
    buildBinary(t.binary, t.arch, t.versions, generation);
  }

  // the pre-multi-binary layout wrote flat at the root; it is fully replaced
  // by the per-binary trees above
  for (const legacy of ["symbols", "names", "meta.json"]) {
    const p = join(OUT, legacy);
    if (existsSync(p)) {
      rmSync(p, { recursive: true, force: true });
      console.log(`[rva-index] removed legacy flat artifact ${legacy}`);
    }
  }

  if (!onlyBinary) {
    writeFileSync(GENERATION_FILE, generation + "\n");
    console.log(`[rva-index] generation ${generation} recorded`);
  }
}

main();
