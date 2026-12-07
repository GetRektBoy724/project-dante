/**
 * Recovery for winbindex entries indexed from Windows Update packages.
 *
 * Winbindex has two data sources: files it found on VirusTotal or in ISOs
 * carry full PE-derived metadata (version, virtualSize); files indexed only
 * from update packages were never parsed as PEs — the delta compression
 * header yields the output TimeDateStamp, the last section's
 * (VirtualAddress, PointerToRawData), and the SHA256, but no version and no
 * SizeOfImage (see m417z's "Winbindex Download Links - From 80% to
 * 100%(-ish)").
 *
 * Both missing values are recoverable:
 *   - the file's own version lives in the KB record's assembly manifest
 *     (assemblyIdentity.version, e.g. win32k 10.0.28000.3620)
 *   - msdl addresses files by (name, TimeDateStamp, SizeOfImage); the delta
 *     header bounds SizeOfImage to a handful of page-aligned candidates,
 *     one of which answers 302 on the symbol server
 */

const FILE_VERSION_RE = /^(\d+\.\d+\.\d+\.\d+)/;
const PAGE = 0x1000;

export interface DeltaFileFields {
  size?: number;
  lastSectionVirtualAddress?: number;
  lastSectionPointerToRawData?: number;
}

interface AssemblyRecord {
  assemblies?: Record<string, { assemblyIdentity?: { version?: string } }>;
  updateInfo?: { releaseVersion?: string };
}

export interface KbWindowsVersions {
  windowsVersions?: Record<string, Record<string, AssemblyRecord>>;
}

/**
 * The file's own version, from the KB records. The assembly manifest is
 * authoritative (it names the binary's file version — a driver's version
 * often differs from the OS build it shipped in); updateInfo.releaseVersion
 * (the OS build) is the fallback for entries with no assembly records.
 */
export function recoverFileVersion(entry: KbWindowsVersions): string | null {
  let fromRelease: string | null = null;
  for (const kbs of Object.values(entry.windowsVersions ?? {})) {
    for (const kb of Object.values(kbs)) {
      for (const assembly of Object.values(kb.assemblies ?? {})) {
        const m = assembly.assemblyIdentity?.version?.match(FILE_VERSION_RE);
        if (m) return m[1]!;
      }
      if (fromRelease == null) {
        const m = kb.updateInfo?.releaseVersion?.match(FILE_VERSION_RE);
        if (m) fromRelease = m[1]!;
      }
    }
  }
  return fromRelease;
}

/**
 * Candidate SizeOfImage values, most likely first (descending), or null
 * when the entry lacks the delta fields or they are inconsistent.
 *
 * The last section's VirtualAddress is page-aligned and SizeOfImage sits
 * above it by at least one page; the upper bound is the last section's
 * size-plus-signatures rounded up to a page:
 *   top = VA + ceil((fileSize - lastSection.PointerToRawData) / PAGE)
 * Verified live: win32k 10.0.28000.3620 (VA 0xBF000, raw 0xBC200, size
 * 0xCA2E8) → 14 candidates 0xCD000..0xC0000; the 6th (0xC8000) is the
 * real one and answers 302 on msdl.
 */
export function candidateImageSizes(fileInfo: DeltaFileFields): number[] | null {
  const va = fileInfo.lastSectionVirtualAddress;
  const raw = fileInfo.lastSectionPointerToRawData;
  const size = fileInfo.size;
  if (va == null || raw == null || size == null) return null;
  if (size <= raw || va % PAGE !== 0) return null;
  const top = va + Math.ceil((size - raw) / PAGE) * PAGE;
  const out: number[] = [];
  for (let s = top; s > va; s -= PAGE) out.push(s);
  return out;
}
