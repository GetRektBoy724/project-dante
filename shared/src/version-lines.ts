/**
 * Windows version lines and the enablement-package structure.
 *
 * A Windows version line is either a BASE line (a new kernel generation:
 * its ntoskrnl carries the line's own build number) or an ENABLEMENT line
 * (a marketing version delivered as a small package that flips the reported
 * OS build number while every system file — including ntoskrnl — stays on
 * the base line's versioning). The UBR is shared across the stack: the
 * enablement package does not change it, and cumulative updates bump the
 * base and all its enablement lines together.
 *
 * Verified against a live 26H2 device: OS reports 26300.9974 (RtlGetVersion)
 * while ntoskrnl.exe's file version is 10.0.26100.9974.
 *
 * Consequences (documented in usage.md):
 * - Windows version → file version: unambiguous (strip the enablement line
 *   down to its base).
 * - File version → Windows version: NOT unambiguous — the same file ships
 *   on every enablement version of its line; only the device knows which
 *   it took (RtlGetVersion).
 */

export interface VersionLine {
  /** The ntoskrnl file-version build number this line keys on. */
  fileBuild: number;
  /** Windows version names over this file line, oldest first. */
  names: string[];
  /** The OS build numbers devices can report over this file line, same order. */
  osBuilds: number[];
}

/** Every line the corpus can reach, keyed by file build. */
export const VERSION_LINES: VersionLine[] = [
  { fileBuild: 10240, names: ["1507"], osBuilds: [10240] },
  { fileBuild: 10586, names: ["1511"], osBuilds: [10586] },
  { fileBuild: 14393, names: ["1607"], osBuilds: [14393] },
  { fileBuild: 15063, names: ["1703"], osBuilds: [15063] },
  { fileBuild: 16299, names: ["1709"], osBuilds: [16299] },
  { fileBuild: 17134, names: ["1803"], osBuilds: [17134] },
  { fileBuild: 17763, names: ["1809"], osBuilds: [17763] },
  { fileBuild: 18362, names: ["1903", "1909"], osBuilds: [18362, 18363] },
  {
    fileBuild: 19041,
    names: ["2004", "20H2", "21H1", "21H2", "22H2"],
    osBuilds: [19041, 19042, 19043, 19044, 19045],
  },
  { fileBuild: 22000, names: ["21H2"], osBuilds: [22000] },
  { fileBuild: 22621, names: ["22H2", "23H2"], osBuilds: [22621, 22631] },
  { fileBuild: 26100, names: ["24H2", "25H2", "26H2"], osBuilds: [26100, 26200, 26300] },
  { fileBuild: 28000, names: ["26H1"], osBuilds: [28000] },
];

/**
 * The line a file build belongs to: the entry whose fileBuild is the largest
 * at-or-below it. Unknown (future) builds resolve to the newest line.
 */
export function lineOf(fileBuild: number): VersionLine | null {
  let best: VersionLine | null = null;
  for (const line of VERSION_LINES) {
    if (line.fileBuild <= fileBuild) best = line;
  }
  return best;
}

/**
 * The Windows versions a file version serves, newest first — the honest
 * label for a corpus build: a 26100.x file ships on 24H2, 25H2, AND 26H2
 * devices (the enablement lines never appear as file versions).
 */
export function windowsVersionsOf(fileBuild: number): string[] {
  return lineOf(fileBuild)?.names.slice().reverse() ?? [];
}

/**
 * The OS build a Windows version maps to for this file line, when the
 * device runs that version. `osBuildOf(26100, "25H2")` = 26200 — the build
 * RtlGetVersion would report on a 25H2 device running a 26100.x kernel.
 */
export function osBuildOf(fileBuild: number, name: string): number | null {
  const line = lineOf(fileBuild);
  if (!line) return null;
  const i = line.names.indexOf(name);
  return i >= 0 ? line.osBuilds[i]! : null;
}

/**
 * The file-version build line for a reported OS build: strips an enablement
 * line down to its base. `fileBaseOf(26300)` = 26100 — the corpus build
 * line to look up when RtlGetVersion reports 26300.
 */
export function fileBaseOf(osBuild: number): number | null {
  let best: number | null = null;
  for (const line of VERSION_LINES) {
    for (const b of line.osBuilds) {
      if (b <= osBuild) best = line.fileBuild;
    }
  }
  return best;
}
