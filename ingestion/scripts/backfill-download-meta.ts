import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fetchBinaryEntries } from "../src/discovery/multibinary.js";
import { recoverFileVersion, candidateImageSizes, type KbWindowsVersions, type DeltaFileFields } from "../src/discovery/delta-recovery.js";
import { SymsrvClient, peUrl, PDB_NAME_BY_BINARY, ArtifactUnavailableError } from "../src/symsrv/symsrv.js";

/**
 * One-time backfill: writes pdbName / sizeOfImage / peSha256 into every
 * store-index entry, from the sources the ingest already trusted — the
 * known-builds registries (kernel x64 + arm64) and winbindex's per-driver
 * datasets. The PDB name comes from the probe-verified per-binary map (read
 * from each binary's own PE debug directory, so the fltMgr camelCase trap is
 * encoded, not guessed).
 *
 * Joins on version + PE timestamp: some version strings ship in two files
 * (different sha256), and the timestamp disambiguates. Entries the sources
 * cannot resolve are reported and fail the run — a silently missing link
 * field would look like a working feature.
 *
 * Usage: tsx scripts/backfill-download-meta.ts
 */

const ROOT = join(import.meta.dirname, "..", "..");
const STORE = join(ROOT, "data", "store");

interface IndexEntry {
  buildnumber: string;
  arch: string;
  binary: string;
  timestamp: number;
  pdbName?: string;
  sizeOfImage?: number;
  peSha256?: string;
}

interface Source {
  sha256: string;
  peTimestamp: number;
  virtualSize: number | null;
}

async function driverSource(binary: string): Promise<Map<string, Source[]>> {
  const raw = await fetchBinaryEntries(binary);
  const byVersion = new Map<string, Source[]>();
  for (const [sha, entry] of Object.entries(raw)) {
    const info = (entry as { fileInfo?: { machineType?: number; timestamp?: number; virtualSize?: number; version?: string } })
      .fileInfo;
    if (info?.machineType !== 34404) continue;
    if (typeof info.timestamp !== "number") continue;
    const version = info.version?.match(/^(\d+\.\d+\.\d+\.\d+)/)?.[1];
    if (!version) continue;
    const list = byVersion.get(version) ?? [];
    list.push({ sha256: sha, peTimestamp: info.timestamp, virtualSize: info.virtualSize ?? null });
    byVersion.set(version, list);
  }
  return byVersion;
}

function registrySource(path: string): Map<string, Source[]> {
  const reg = JSON.parse(readFileSync(path, "utf-8")) as {
    builds: Array<{ version: string; sha256: string; peTimestamp: number; virtualSize: number | null }>;
  };
  const byVersion = new Map<string, Source[]>();
  for (const b of reg.builds) {
    // registry versions carry trailing labels ("10.0.10240.16384 (th1…)")
    const version = b.version.match(/^(\d+\.\d+\.\d+\.\d+)/)?.[1];
    if (!version) continue;
    const list = byVersion.get(version) ?? [];
    list.push({ sha256: b.sha256, peTimestamp: b.peTimestamp, virtualSize: b.virtualSize });
    byVersion.set(version, list);
  }
  return byVersion;
}

function pick(
  candidates: Source[] | undefined,
  timestamp: number,
): { source: Source; how: string } | { error: string } {
  if (candidates == null) return { error: "not in source" };
  const exact = candidates.filter((c) => c.peTimestamp === timestamp);
  if (exact.length === 1) return { source: exact[0]!, how: "version+timestamp" };
  if (exact.length > 1) return { error: `${exact.length} source files share version+timestamp` };
  if (candidates.length === 1) return { source: candidates[0]!, how: "version only" };
  return { error: `${candidates.length} source files share the version; timestamps differ` };
}

async function main(): Promise<void> {
  const idxPath = join(STORE, "index.json");
  const idx = JSON.parse(readFileSync(idxPath, "utf-8")) as {
    updated: string;
    builds: IndexEntry[];
  };

  const sources = new Map<string, Map<string, Source[]>>();
  sources.set("ntoskrnl.exe/x64", registrySource(join(ROOT, "data", "known-builds.json")));
  sources.set("ntoskrnl.exe/arm64", registrySource(join(ROOT, "data", "known-builds-arm64.json")));
  const rawDrivers = new Map<string, Record<string, unknown>>();
  for (const binary of ["win32k.sys", "fltmgr.sys", "netio.sys"]) {
    console.log(`[backfill] fetching winbindex ${binary}...`);
    const raw = await fetchBinaryEntries(binary);
    rawDrivers.set(binary, raw);
    sources.set(`${binary}/x64`, await driverSource(binary));
  }

  const client = new SymsrvClient({ maxBytes: 2_000_000_000, maxMs: 30 * 60_000, maxAttempts: 3 });

  /**
   * MSU-indexed driver entries carry no fileInfo.version — the ingest
   * recovered it from the KB assembly manifest and probed the page-aligned
   * image-size candidates. The dataset may have churned since the ingest
   * (delta entries reclassified under direct versions), so match on the
   * RECOVERED version. Identity is verified by hash when the probed PE
   * hashes to a dataset key; winbindex's KB manifest is the version claim —
   * the same trust the original ingest used. When the probed file hashes
   * to a different (reclassified) key, its actual digest is recorded —
   * peSha256 must describe the file the LINK serves, not a manifest label.
   */
  async function recoverMsuDriver(
    binary: string,
    version: string,
    storeTimestamp: number,
  ): Promise<Source | null> {
    const raw = rawDrivers.get(binary) ?? {};
    let fallback: Source | null = null;
    for (const [sha, entry] of Object.entries(raw)) {
      const e = entry as KbWindowsVersions & { fileInfo?: DeltaFileFields & { machineType?: number; timestamp?: number; virtualSize?: number } };
      if (e.fileInfo?.machineType !== 34404) continue;
      if (recoverFileVersion(e) !== version) continue;
      const ts = e.fileInfo.timestamp;
      if (typeof ts !== "number") continue;
      const attempts: Array<[number, number]> = [];
      if (typeof e.fileInfo.virtualSize === "number") attempts.push([ts, e.fileInfo.virtualSize]);
      for (const vs of candidateImageSizes(e.fileInfo) ?? []) attempts.push([ts, vs]);
      if (storeTimestamp !== ts) {
        for (const [, vs] of attempts.slice()) attempts.push([storeTimestamp, vs]);
      }
      for (const [t, vs] of attempts) {
        try {
          const bytes = await client.get(peUrl(binary, t, vs));
          if (bytes.byteLength === 0) continue;
          const digest = createHash("sha256").update(bytes).digest("hex");
          const found: Source = { sha256: digest, peTimestamp: t, virtualSize: vs };
          if (digest === sha) return found;
          fallback ??= found;
        } catch (err) {
          if (err instanceof ArtifactUnavailableError) continue;
          throw err;
        }
      }
    }
    return fallback;
  }

  const misses: string[] = [];
  const partial: string[] = [];
  const ambiguous: string[] = [];
  let filled = 0;
  let already = 0;

  for (const e of idx.builds) {
    if (e.pdbName != null && e.sizeOfImage != null && e.peSha256 != null) {
      already++;
      continue;
    }
    let source: Source | null = null;
    let how = "";
    const result = pick(sources.get(`${e.binary}/${e.arch}`)?.get(e.buildnumber), e.timestamp);
    if ("source" in result) {
      source = result.source;
      how = result.how;
    } else if (e.binary !== "ntoskrnl.exe") {
      const recovered = await recoverMsuDriver(e.binary, e.buildnumber, e.timestamp);
      if (recovered != null) {
        source = recovered;
        how = "msu probe";
      }
    }
    // the PDB identity (guid+age) is already in the entry, so the PDB link
    // is fillable for every build; the PE link needs sizeOfImage, which a
    // source may genuinely lack (e.g. an arm64 build winbindex no longer
    // lists) — fill what is known, warn on the rest
    e.pdbName = PDB_NAME_BY_BINARY[e.binary];
    if (e.pdbName == null) {
      misses.push(`${e.binary}: no pdbName mapping`);
      continue;
    }
    if (source == null) {
      partial.push(`${e.binary}/${e.arch} ${e.buildnumber}: PDB only (no PE source)`);
      filled++;
      continue;
    }
    e.sizeOfImage = source.virtualSize ?? undefined;
    e.peSha256 = source.sha256;
    if (e.sizeOfImage == null || e.peSha256 == null) {
      partial.push(`${e.binary}/${e.arch} ${e.buildnumber}: PDB only (source lacks PE fields)`);
      filled++;
      continue;
    }
    filled++;
    if (how === "version only") ambiguous.push(`${e.binary} ${e.buildnumber} joined on version only`);
  }

  console.log(
    `[backfill] ${idx.builds.length} entries: ${filled} filled, ${already} already complete, ` +
      `${partial.length} PDB-only, ${misses.length} failures`,
  );
  for (const m of misses) console.log(`  MISS ${m}`);
  for (const p of partial) console.log(`  PARTIAL ${p}`);
  for (const a of ambiguous) console.log(`  SOFT-JOIN ${a}`);
  if (misses.length > 0) {
    console.error(`[backfill] refusing to write: ${misses.length} entries could not be resolved`);
    process.exit(1);
  }

  idx.updated = new Date().toISOString();
  writeFileSync(idxPath, JSON.stringify(idx) + "\n");
  console.log("[backfill] index.json written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
