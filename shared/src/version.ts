/**
 * Windows version ordering.
 *
 * Version strings must never be compared lexicographically: "10.0.26100.863"
 * sorts after "10.0.26100.8521" as text but is an older build. The store used
 * localeCompare, which misordered the build list and any range derived from it.
 */

export interface ParsedVersion {
  build: number;
  ubr: number;
}

/** "10.0.26100.9974 (WinBuild…)" -> { build: 26100, ubr: 9974 }. */
export function parseVersion(label: string): ParsedVersion | null {
  const m = /^\d+\.\d+\.(\d+)(?:\.(\d+))?/.exec(label.trim());
  if (!m) return null;
  return { build: Number(m[1]), ubr: m[2] != null ? Number(m[2]) : 0 };
}

/**
 * Ascending by (build, ubr). Labels that do not parse fall back to string
 * comparison so a malformed entry still sorts deterministically.
 */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return a.localeCompare(b);
  return va.build - vb.build || va.ubr - vb.ubr;
}

/** Newest first — the order the corpus index and the site use. */
export function compareVersionsDesc(a: string, b: string): number {
  return compareVersions(b, a);
}
