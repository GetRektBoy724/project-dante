import { z } from "zod";
import { candidateImageSizes, recoverFileVersion, type KbWindowsVersions } from "./delta-recovery.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

/**
 * Verified against m417z/winbindex gh-pages data/by_filename_compressed/
 * ntoskrnl.exe.json.gz (2026-12): a gzip'd JSON object keyed by SHA256; each
 * entry has fileInfo (size, hashes, machineType, timestamp, virtualSize,
 * version) and windowsVersions.
 */
const WinbindexEntry = z.object({
  fileInfo: z.object({
    size: z.number(),
    // MSU-indexed entries (delta files) carry only sha256 — no PE hashes,
    // no version, no virtualSize. The KB assembly manifest names the
    // version; the delta header bounds the image size to page-aligned
    // candidates (see delta-recovery.ts).
    md5: z.string().optional(),
    sha1: z.string().optional(),
    // MSU-indexed entries from older update packages carry only md5; the
    // winbindex map key is the entry's content identity either way
    sha256: z.string().optional(),
    machineType: z.number(),
    timestamp: z.number(),
    virtualSize: z.number().optional(),
    version: z.string().optional(),
    lastSectionVirtualAddress: z.number().optional(),
    lastSectionPointerToRawData: z.number().optional(),
    description: z.string().optional(),
  }),
  windowsVersions: z.record(z.string(), z.unknown()).optional(),
});

export type WinbindexEntry = z.infer<typeof WinbindexEntry>;

export interface BuildCandidate {
  sha256: string;
  version: string;
  peTimestamp: number;
  /** Null for MSU-indexed entries — probe virtualSizeCandidates instead. */
  virtualSize: number | null;
  /** Page-aligned image-size candidates (descending), when virtualSize is null. */
  virtualSizeCandidates: number[] | null;
  size: number;
}

const WINBINDEX_RAW =
  "https://raw.githubusercontent.com/m417z/winbindex/gh-pages/data/by_filename_compressed";

/**
 * winbindex serves the ARM64 dataset from a separate host path
 * (m417z.com/winbindex-data-arm64/) rather than the gh-pages tree; the
 * entry shape is identical. x86 shares the x64 file (filtered by
 * machineType); arm64 is its own dataset, all machineType 43620.
 */
const WINBINDEX_ARM64 = "https://m417z.com/winbindex-data-arm64/by_filename_compressed";

function datasetUrl(binary: string, arch: string): string {
  const base = arch === "arm64" ? WINBINDEX_ARM64 : WINBINDEX_RAW;
  return `${base}/${binary}.json.gz`;
}

export async function fetchNtoskrnlEntries(
  arch: "x64" | "x86" | "arm64",
  fetchFn: typeof fetch = fetch,
): Promise<BuildCandidate[]> {
  const res = await fetchFn(datasetUrl("ntoskrnl.exe", arch));
  if (!res.ok) {
    throw new Error(`winbindex fetch failed: ${res.status}`);
  }
  const gz = new Uint8Array(await res.arrayBuffer());
  const json = await gunzipJson(gz);

  const candidates: BuildCandidate[] = [];
  for (const [sha256, raw] of Object.entries(json as Record<string, unknown>)) {
    const parsed = WinbindexEntry.safeParse(raw);
    if (!parsed.success) continue;
    const info = parsed.data.fileInfo;
    // machineType: 34404 = amd64, 332 = i386, 43620 = arm64
    const expected = arch === "arm64" ? 43620 : arch === "x64" ? 34404 : 332;
    if (info.machineType !== expected) continue;
    const version =
      info.version?.match(/^(\d+\.\d+\.\d+\.\d+)/)?.[1] ??
      recoverFileVersion(parsed.data as KbWindowsVersions);
    if (!version) continue;
    const virtualSize = info.virtualSize ?? null;
    candidates.push({
      sha256: info.sha256 ?? sha256,
      version,
      peTimestamp: info.timestamp,
      virtualSize,
      virtualSizeCandidates:
        virtualSize != null ? null : candidateImageSizes(info),
      size: info.size ?? 0,
    });
  }
  // Sort by version descending so the newest build comes first.
  return candidates.sort((a, b) => compareVersions(b.version, a.version));
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[. ()]/).filter((s) => /^\d+$/.test(s)).map(Number);
  const pb = b.split(/[. ()]/).filter((s) => /^\d+$/.test(s)).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

async function gunzipJson(gz: Uint8Array): Promise<unknown> {
  const zlib = await import("node:zlib");
  return JSON.parse(zlib.gunzipSync(Buffer.from(gz)).toString("utf-8"));
}

/**
 * The append-only known-builds registry: every build discovered by ANY
 * source is ours forever. If winbindex goes dark, discovery degrades to
 * what we already know — never loses the corpus.
 */
export const Registry = z.object({
  updated: z.string(),
  builds: z.array(
    z.object({
      version: z.string(),
      sha256: z.string(),
      peTimestamp: z.number(),
      /**
       * Null for MSU-indexed entries until a download probe resolves the
       * true SizeOfImage — the candidates needed to probe survive in the
       * registry so a run with winbindex dark can still fetch them.
       */
      virtualSize: z.number().nullable(),
      virtualSizeCandidates: z.array(z.number()).nullable().optional(),
      discoveredBy: z.string(),
      discoveredAt: z.string(),
    }),
  ),
});
export type Registry = z.infer<typeof Registry>;

export class KnownBuildsRegistry {
  private registry: Registry;

  constructor(
    private readonly path: string,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    this.registry = existsSync(path)
      ? Registry.parse(JSON.parse(readFileSync(path, "utf-8")))
      : { updated: this.now(), builds: [] };
  }

  /** Append-only: adds unknown builds; NEVER removes or rewrites entries. */
  addAll(candidates: BuildCandidate[], source: string): { added: number } {
    const known = new Set(this.registry.builds.map((b) => b.sha256));
    let added = 0;
    for (const c of candidates) {
      if (known.has(c.sha256)) continue;
      this.registry.builds.push({
        version: c.version,
        sha256: c.sha256,
        peTimestamp: c.peTimestamp,
        virtualSize: c.virtualSize,
        virtualSizeCandidates: c.virtualSizeCandidates,
        discoveredBy: source,
        discoveredAt: this.now(),
      });
      known.add(c.sha256);
      added++;
    }
    this.registry.updated = this.now();
    return { added };
  }

  /**
   * Records the SizeOfImage a download probe resolved for an MSU-indexed
   * entry. Completing a null is a backfill (like the store's rv backfill),
   * not a rewrite: overwriting an already-known size is refused so a probe
   * bug can never silently contradict PE-derived metadata.
   */
  backfillVirtualSize(sha256: string, size: number): boolean {
    const entry = this.registry.builds.find((b) => b.sha256 === sha256);
    if (!entry || entry.virtualSize != null) return false;
    entry.virtualSize = size;
    entry.virtualSizeCandidates = null;
    this.registry.updated = this.now();
    return true;
  }

  /** Rewriting entries is a hard error: the registry only ever grows. */
  save(): void {
    this.registry.builds.sort((a, b) => compareVersions(b.version, a.version));
    writeFileSync(this.path, JSON.stringify(this.registry, null, 2) + "\n");
  }

  builds(): readonly Registry["builds"][number][] {
    return this.registry.builds;
  }
}
