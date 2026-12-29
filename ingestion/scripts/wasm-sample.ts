import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildMeta } from "@dante/shared";

/**
 * Selects the WASM gate sample from data/pdb-cache and writes it to
 * test/fixtures/wasm-sample.json. The cache is local-only (gitignored), so
 * the committed sample is what makes the gate reproducible: it names each
 * PDB by its cache filename and carries the matching data/store/index.json
 * entry, from which test/wasm-sample.test.ts rebuilds the store's buildHash.
 *
 * Deterministic: the same cache and index always yield the same sample.
 *   - 20 PDBs at even size quantiles across the cache (size stratification)
 *   - the largest and smallest cached PDBs (must-include)
 *   - for every binary/arch pair not yet covered, the largest cached PDB
 *     of that pair (so all five binaries appear on both arches)
 *
 * Usage: npx tsx scripts/wasm-sample.ts
 */

const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = join(ROOT, "data", "pdb-cache");
const INDEX = join(ROOT, "data", "store", "index.json");
const OUT = join(import.meta.dirname, "..", "test", "fixtures", "wasm-sample.json");

const MUST_INCLUDE = ["ddcf616cc7fc.pdb", "abf685432502.pdb"];
const QUANTILES = 20;
const MIN_SAMPLE = 20;

type IndexEntry = BuildMeta & { buildHash: string; rv: number };

interface SampleEntry {
  file: string;
  bytes: number;
  build: IndexEntry;
}

interface Cached {
  file: string;
  bytes: number;
  build: IndexEntry;
}

function main(): void {
  if (!existsSync(CACHE)) throw new Error(`data/pdb-cache is absent; nothing to sample (${CACHE})`);

  // the cache names a PDB by the first 12 hex chars of its PE's sha256
  const byFile = new Map<string, IndexEntry>();
  const index = JSON.parse(readFileSync(INDEX, "utf-8")) as { builds: IndexEntry[] };
  for (const b of index.builds) {
    if (b.peSha256) byFile.set(`${b.peSha256.slice(0, 12)}.pdb`, b);
  }

  const cached: Cached[] = readdirSync(CACHE)
    .filter((n) => n.endsWith(".pdb") && byFile.has(n))
    .map((file) => ({ file, bytes: statSync(join(CACHE, file)).size, build: byFile.get(file)! }))
    .sort((a, b) => a.bytes - b.bytes || a.file.localeCompare(b.file));

  const chosen = new Map<string, Cached>();
  for (let i = 0; i < QUANTILES; i++) {
    const e = cached[Math.floor((i * cached.length) / QUANTILES)];
    if (e) chosen.set(e.file, e);
  }
  for (const file of MUST_INCLUDE) {
    const e = cached.find((c) => c.file === file);
    if (!e) throw new Error(`mandated sample ${file} is not in the cache`);
    chosen.set(e.file, e);
  }
  // cached is ascending, so the last entry of a pair is its largest
  for (const e of [...cached].reverse()) {
    const covered = [...chosen.values()].some(
      (c) => c.build.binary === e.build.binary && c.build.arch === e.build.arch,
    );
    if (!covered) chosen.set(e.file, e);
  }

  const sample: SampleEntry[] = [...chosen.values()]
    .sort((a, b) => a.bytes - b.bytes || a.file.localeCompare(b.file))
    .map(({ file, bytes, build }) => ({ file, bytes, build }));

  const pairs = new Set(sample.map((s) => `${s.build.binary}/${s.build.arch}`));
  if (sample.length < MIN_SAMPLE) throw new Error(`sample has ${sample.length} PDBs, needs >= ${MIN_SAMPLE}`);

  writeFileSync(
    OUT,
    `${JSON.stringify({ note: "Written by scripts/wasm-sample.ts; do not edit by hand.", sample }, null, 2)}\n`,
  );
  console.log(`wasm-sample: ${sample.length} PDBs over ${pairs.size} binary/arch pairs -> ${OUT}`);
  for (const s of sample) {
    console.log(`  ${s.file}  ${String(s.bytes).padStart(9)} B  ${s.build.binary}/${s.build.arch} ${s.build.buildnumber}`);
  }
}

main();
