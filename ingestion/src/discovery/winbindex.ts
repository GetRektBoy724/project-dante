import { z } from "zod";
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
    md5: z.string(),
    sha1: z.string(),
    sha256: z.string(),
    machineType: z.number(),
    timestamp: z.number(),
    virtualSize: z.number(),
    version: z.string(),
    description: z.string().optional(),
  }),
  windowsVersions: z.record(z.string(), z.unknown()).optional(),
});

export type WinbindexEntry = z.infer<typeof WinbindexEntry>;

export interface BuildCandidate {
  sha256: string;
  version: string;
  peTimestamp: number;
  virtualSize: number;
  size: number;
}

const WINBINDEX_RAW =
  "https://raw.githubusercontent.com/m417z/winbindex/gh-pages/data/by_filename_compressed";

export async function fetchNtoskrnlEntries(
  arch: "x64" | "x86",
  fetchFn: typeof fetch = fetch,
): Promise<BuildCandidate[]> {
  const res = await fetchFn(`${WINBINDEX_RAW}/ntoskrnl.exe.json.gz`);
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
    // machineType 34404 = amd64, 332 = i386
    if (arch === "x64" && info.machineType !== 34404) continue;
    if (arch === "x86" && info.machineType !== 332) continue;
    candidates.push({
      sha256,
      version: info.version,
      peTimestamp: info.timestamp,
      virtualSize: info.virtualSize,
      size: info.size,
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
      virtualSize: z.number(),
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
        discoveredBy: source,
        discoveredAt: this.now(),
      });
      known.add(c.sha256);
      added++;
    }
    this.registry.updated = this.now();
    return { added };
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
