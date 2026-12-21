import { z } from "zod";
import { readFileSync } from "node:fs";
import { compareVersions } from "@dante/shared";
import { candidateImageSizes, recoverFileVersion } from "./delta-recovery.js";

/**
 * Multi-binary winbindex discovery.
 *
 * Non-ntoskrnl binaries don't change with every OS build — win32k.sys
 * shipped ~120 distinct files across our 1,103-build corpus. winbindex
 * records which file (SHA256) shipped in which KB, and BASE entries are the
 * RTM ISO files. The corpus is keyed by OS build; the files are keyed by
 * their own version. This module resolves the two:
 *
 *   winbindex entry (unique file, keyed by SHA256)
 *     → windowsVersions.<line>.<KB>.updateInfo.releaseVersion = OS build
 *
 *   our OS build → "file in effect" = the newest file at-or-before it
 *   (inheritance, exactly like the timeline state index)
 */

const WINBINDEX_RAW =
  "https://raw.githubusercontent.com/m417z/winbindex/gh-pages/data/by_filename_compressed";

/** winbindex serves ARM64 from a separate host; the entry shape is identical. */
const WINBINDEX_ARM64 = "https://m417z.com/winbindex-data-arm64/by_filename_compressed";

function datasetHost(arch: "x64" | "arm64"): string {
  return arch === "arm64" ? WINBINDEX_ARM64 : WINBINDEX_RAW;
}

/** The PE machine header value winbindex records per architecture. */
export const MACHINE_TYPE: Record<"x64" | "arm64", number> = {
  x64: 34404,
  arm64: 43620,
};

export const WinbindexFileInfo = z.object({
  machineType: z.number(),
  timestamp: z.number(),
  virtualSize: z.number(),
  version: z.string(),
  size: z.number(),
});

export type WinbindexFileInfo = z.infer<typeof WinbindexFileInfo>;

/** One unique file, with the OS builds it shipped in. */
export interface BinaryFileCandidate {
  /** The file's own version, e.g. "10.0.26100.1" — the store key. */
  fileVersion: string;
  /** PE timestamp for the msdl path. */
  peTimestamp: number;
  /**
   * PE image size for the msdl path; null for MSU-indexed entries whose
   * delta header only bounds it — probe virtualSizeCandidates instead.
   */
  virtualSize: number | null;
  /** Page-aligned image-size candidates (descending), when virtualSize is null. */
  virtualSizeCandidates: number[] | null;
  /** SHA256 of the PE (the winbindex key). */
  sha256: string;
  /** The OS builds this file is known to have shipped in (KB/BASE records). */
  osBuilds: string[];
  /** True if a BASE (RTM ISO) entry — the file shipped with the line's base. */
  isBase: boolean;
}

/** The complete resolution for one binary. */
export interface BinaryResolution {
  binary: string;
  /** Unique files to ingest, sorted oldest → newest by file version. */
  files: BinaryFileCandidate[];
  /** Every corpus OS build → the file in effect (inheritance applied). */
  osBuildToFile: Map<string, BinaryFileCandidate>;
  /** OS builds with no file at-or-before them (before the binary first shipped). */
  uncovered: string[];
}

export interface RawEntry {
  fileInfo: {
    machineType?: number;
    timestamp?: number;
    virtualSize?: number;
    version?: string;
    size?: number;
    lastSectionVirtualAddress?: number;
    lastSectionPointerToRawData?: number;
  };
  windowsVersions?: Record<string, Record<string, {
    updateInfo?: { releaseVersion?: string };
    assemblies?: Record<string, { assemblyIdentity?: { version?: string } }>;
  }>>;
}

/** One dataset fetch with retry: raw.githubusercontent stalls mid-read
 *  often enough (observed in production runs) that a single attempt cannot
 *  be the difference between a full run and a crash. */
async function fetchWithRetry(
  url: string,
  fetchFn: typeof fetch,
  attempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 2000 * 2 ** (attempt - 2)));
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(120_000) });
      if (res.ok) return res;
      // 4xx won't improve with retries; 5xx might
      if (res.status < 500 && res.status !== 429) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`fetch failed: ${url}`);
}

export async function fetchBinaryEntries(
  binary: string,
  arch: "x64" | "arm64" = "x64",
  fetchFn: typeof fetch = fetch,
): Promise<Record<string, RawEntry>> {
  const res = await fetchWithRetry(`${datasetHost(arch)}/${binary}.json.gz`, fetchFn);
  if (!res.ok) throw new Error(`winbindex ${binary} ${arch}: HTTP ${res.status}`);
  const { gunzipSync } = await import("node:zlib");
  const gz = new Uint8Array(await res.arrayBuffer());
  return JSON.parse(gunzipSync(gz).toString("utf8")) as Record<string, RawEntry>;
}

/**
 * Resolves a binary's files and the OS-build → file mapping, with
 * inheritance: a build without its own KB record inherits the file from the
 * most recent known build at-or-before it.
 *
 * @param binary     e.g. "netio.sys"
 * @param corpusBuilds  our OS builds, oldest → newest (sorted by the caller)
 */
export function resolveBinary(
  binary: string,
  rawEntries: Record<string, RawEntry>,
  corpusBuilds: string[],
  arch: "x64" | "arm64" = "x64",
): BinaryResolution {
  // 1. collect unique files of this architecture with numeric identity fields
  const files = new Map<string, BinaryFileCandidate>();
  const osBuildToFileSha = new Map<string, Set<string>>();

  for (const [sha, entry] of Object.entries(rawEntries)) {
    const info = entry.fileInfo;
    if (info == null || info.machineType !== MACHINE_TYPE[arch]) continue;
    if (typeof info.timestamp !== "number") continue;
    // MSU-indexed entries (delta files) carry no PE-derived version — the
    // KB record's assembly manifest names the file's own version
    const fileVersion =
      info.version?.match(/^(\d+\.\d+\.\d+\.\d+)/)?.[1] ?? recoverFileVersion(entry);
    if (!fileVersion) continue;    // ...and no SizeOfImage — the delta header bounds it to page-aligned
    // candidates that the download path probes against msdl
    const virtualSize = typeof info.virtualSize === "number" ? info.virtualSize : null;
    const virtualSizeCandidates =
      virtualSize != null ? null : candidateImageSizes(info);

    let candidate = files.get(sha);
    if (!candidate) {
      candidate = {
        fileVersion,
        peTimestamp: info.timestamp,
        virtualSize,
        virtualSizeCandidates,
        sha256: sha,
        osBuilds: [],
        isBase: false,
      };
      files.set(sha, candidate);
    }

    // walk windowsVersions → KBs → OS builds
    for (const kbs of Object.values(entry.windowsVersions ?? {})) {
      for (const [kb, payload] of Object.entries(kbs)) {
        if (kb === "BASE") {
          candidate.isBase = true;
          // BASE = the RTM file; its own version is the line's base build
          if (!candidate.osBuilds.includes(fileVersion)) {
            candidate.osBuilds.push(fileVersion);
          }
        } else if (payload.updateInfo?.releaseVersion) {
          const rv = payload.updateInfo.releaseVersion.match(/^(\d+\.\d+)/)?.[1];
          if (rv) {
            const osBuild = `10.0.${rv}`;
            if (!candidate.osBuilds.includes(osBuild)) {
              candidate.osBuilds.push(osBuild);
            }
          }
        }
      }
    }
  }

  const sortedFiles = [...files.values()].sort((a, b) =>
    compareVersions(a.fileVersion, b.fileVersion),
  );

  // 2. resolve the OS-build → file mapping with inheritance
  const osBuildToFile = new Map<string, BinaryFileCandidate>();
  const uncovered: string[] = [];

  // index: OS build → the newest file that shipped at-or-before it
  // (KB records tell us WHICH file shipped at a specific OS build; for
  // builds without a record, the previous file is still in effect)
  let current: BinaryFileCandidate | null = null;
  let currentIdx = -1;

  for (const osBuild of corpusBuilds) {
    // find a file whose osBuilds include this build
    let found: BinaryFileCandidate | null = null;
    for (const f of sortedFiles) {
      if (f.osBuilds.includes(osBuild)) {
        found = f;
        break;
      }
    }

    if (found) {
      current = found;
      currentIdx = sortedFiles.indexOf(found);
    } else if (current) {
      // inheritance: the current file is still in effect — but only if the
      // current file's version is at-or-before this OS build (a file from a
      // FUTURE build shouldn't apply backward)
      if (compareVersions(current.fileVersion, osBuild) <= 0) {
        // keep current
      } else {
        current = null;
      }
    }

    if (current) {
      osBuildToFile.set(osBuild, current);
    } else {
      uncovered.push(osBuild);
    }
  }

  // 3. only ingest files that are actually referenced
  const usedShas = new Set([...osBuildToFile.values()].map((f) => f.sha256));
  const referencedFiles = sortedFiles.filter((f) => usedShas.has(f.sha256));

  return {
    binary,
    files: referencedFiles,
    osBuildToFile,
    uncovered,
  };
}
