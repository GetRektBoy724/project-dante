import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { fetchBinaryEntries, MACHINE_TYPE } from "../src/discovery/multibinary.js";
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
  file?: string;
  pdbGuid?: string;
  pdbAge?: number;
  pdbName?: string;
  sizeOfImage?: number;
  peSha256?: string;
  pdbAgeMsdl?: number;
}

interface Source {
  sha256: string;
  peTimestamp: number;
  virtualSize: number | null;
}

async function driverSource(binary: string, arch: "x64" | "arm64"): Promise<Map<string, Source[]>> {
  const raw = await fetchBinaryEntries(binary, arch);
  const byVersion = new Map<string, Source[]>();
  for (const [sha, entry] of Object.entries(raw)) {
    const info = (entry as { fileInfo?: { machineType?: number; timestamp?: number; virtualSize?: number; version?: string } })
      .fileInfo;
    if (info?.machineType !== MACHINE_TYPE[arch]) continue;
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

/** Stratified sample across namespaces: oldest, middle, newest of each. */
function picks(builds: IndexEntry[], perNamespace: number): IndexEntry[] {
  const byNamespace = new Map<string, IndexEntry[]>();
  for (const b of builds) {
    const k = `${b.binary}/${b.arch}`;
    const list = byNamespace.get(k) ?? [];
    list.push(b);
    byNamespace.set(k, list);
  }
  const out: IndexEntry[] = [];
  for (const list of byNamespace.values()) {
    for (let i = 0; i < perNamespace; i++) {
      const at = Math.floor(((i + 0.5) * list.length) / perNamespace);
      out.push(list[at]!);
    }
  }
  return out;
}

async function main(): Promise<void> {
  const idxPath = join(STORE, "index.json");
  const idx = JSON.parse(readFileSync(idxPath, "utf-8")) as {
    updated: string;
    builds: IndexEntry[];
  };

  /**
   * The arm64 index entries lost pdbGuid/pdbAge in a rebase conflict
   * resolution (ddf5d302): the entries were hand-spliced without them. The
   * dump documents carry the authoritative values — copy them back.
   */
  const loadDumpMeta = (e: IndexEntry): { pdbGuid: string; pdbAge: number } | null => {
    const p = join(STORE, e.file ?? `dumps/${e.binary}/${e.arch}/${e.buildnumber}.json.br`);
    if (!existsSync(p)) return null;
    const doc = JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8")) as {
      pdbGuid?: string;
      pdbAge?: number;
    };
    if (doc.pdbGuid == null || doc.pdbAge == null) return null;
    return { pdbGuid: doc.pdbGuid, pdbAge: doc.pdbAge };
  };

  // phase 0: pdbGuid restore (from dump docs) and the msdl RSDS age need no
  // network at all — do them first so a flaky dataset fetch cannot block the
  // bulk of the work
  const misses: string[] = [];
  const partial: string[] = [];
  const ambiguous: string[] = [];
  let restored = 0;
  let filled = 0;
  const missingPeSource: IndexEntry[] = [];
  for (const e of idx.builds) {
    if (e.pdbGuid == null) {
      const meta = loadDumpMeta(e);
      if (meta == null) {
        misses.push(`${e.binary}/${e.arch} ${e.buildnumber}: no pdbGuid in entry or dump`);
        continue;
      }
      e.pdbGuid = meta.pdbGuid;
      e.pdbAge = meta.pdbAge;
      restored++;
    }
    if (e.pdbName == null) e.pdbName = PDB_NAME_BY_BINARY[e.binary];
    if (e.pdbAgeMsdl == null && e.pdbGuid != null) e.pdbAgeMsdl = 1;
    if (e.sizeOfImage == null || e.peSha256 == null) missingPeSource.push(e);
  }
  console.log(
    `[backfill] offline phase: ${idx.builds.length} entries, ${missingPeSource.length} need a PE source`,
  );

  const sources = new Map<string, Map<string, Source[]>>();
  const rawDrivers = new Map<string, Record<string, unknown>>();
  if (missingPeSource.length > 0) {
    sources.set("ntoskrnl.exe/x64", registrySource(join(ROOT, "data", "known-builds.json")));
    sources.set("ntoskrnl.exe/arm64", registrySource(join(ROOT, "data", "known-builds-arm64.json")));
    for (const e of missingPeSource) {
      const k = `${e.binary}/${e.arch}`;
      if (sources.has(k) || e.binary === "ntoskrnl.exe") continue;
      console.log(`[backfill] fetching winbindex ${k}...`);
      try {
        const raw = await fetchBinaryEntries(e.binary, e.arch as "x64" | "arm64");
        rawDrivers.set(k, raw);
        sources.set(k, await driverSource(e.binary, e.arch as "x64" | "arm64"));
      } catch (err) {
        console.log(`  PARTIAL ${e.binary}/${e.arch} ${e.buildnumber}: PE source unreachable (${(err as Error).message.slice(0, 60)})`);
      }
    }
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
    arch: "x64" | "arm64",
    version: string,
    storeTimestamp: number,
  ): Promise<Source | null> {
    const raw = rawDrivers.get(`${binary}/${arch}`) ?? {};
    let fallback: Source | null = null;
    for (const [sha, entry] of Object.entries(raw)) {
      const e = entry as KbWindowsVersions & { fileInfo?: DeltaFileFields & { machineType?: number; timestamp?: number; virtualSize?: number } };
      if (e.fileInfo?.machineType !== MACHINE_TYPE[arch]) continue;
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

  // phase 1: PE-side provenance (sizeOfImage + peSha256) for the entries
  // the ingest could not stamp — the PDB link is already complete for every
  // entry; a PE source that cannot be resolved leaves the entry PDB-only
  for (const e of missingPeSource) {
    if (e.pdbName == null) {
      misses.push(`${e.binary}: no pdbName mapping`);
      continue;
    }
    let source: Source | null = null;
    let how = "";
    const result = pick(sources.get(`${e.binary}/${e.arch}`)?.get(e.buildnumber), e.timestamp);
    if ("source" in result) {
      source = result.source;
      how = result.how;
    } else if (e.binary !== "ntoskrnl.exe" && rawDrivers.has(`${e.binary}/${e.arch}`)) {
      const recovered = await recoverMsuDriver(e.binary, e.arch as "x64" | "arm64", e.buildnumber, e.timestamp);
      if (recovered != null) {
        source = recovered;
        how = "msu probe";
      }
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

  // verify the age=1 claim on a stratified sample before writing 2,280
  // entries with it: a wrong age here is a dead link on every build page
  const sample = picks(idx.builds, 15);
  const { execSync } = await import("node:child_process");
  let ok = 0;
  const bad: string[] = [];
  for (const e of sample) {
    const guid = e.pdbGuid!.replace(/-/g, "").toUpperCase();
    const url = `https://msdl.microsoft.com/download/symbols/${e.pdbName}/${guid}${e.pdbAgeMsdl}/${e.pdbName}`;
    let code = "ERR";
    try {
      // ranged GET, not HEAD: msdl answers 405 to HEAD on some paths
    code = execSync(`curl -s -o /dev/null -w '%{http_code}' -r 0-0 '${url}'`).toString().trim();
    } catch { /* curl absent: skip verification */ }
    if (code === "302" || code === "200") ok++;
    else bad.push(`${e.binary}/${e.arch} ${e.buildnumber} -> ${code}`);
  }
  console.log(`[backfill] msdl age sample: ${ok}/${sample.length} valid`);
  for (const b of bad) console.log(`  BAD-AGE ${b}`);
  if (ok < Math.ceil(sample.length * 0.8)) {
    console.error("[backfill] refusing to write: msdl age sample failed");
    process.exit(1);
  }

  const complete = idx.builds.filter(
    (b) => b.pdbName != null && b.pdbAgeMsdl != null && b.sizeOfImage != null && b.peSha256 != null,
  ).length;
  console.log(
    `[backfill] ${idx.builds.length} entries: ${complete} complete, ` +
      `${restored} pdbGuid restored from dumps, ${partial.length} PDB-only, ${misses.length} failures`,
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
