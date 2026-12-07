import { ChangeKind } from "./TypeDiffer.js";
import { compareVersions, parseVersion, type ParsedVersion } from "../version.js";
import type { FieldHistory, OffsetPoint, Timeline, Transition } from "./TimelineDiffer.js";
import { camel, lastSegment } from "./DiffPseudocode.js";

/**
 * Timeline pseudocode — transcription of the Java reference
 * (java/.../api/diff/TimelinePseudocode.java): a chronological change log (one
 * block per transition), a multi-branch build dispatch for fields whose offset
 * varies across the range, and single-accessor lines for stable fields.
 *
 * `buildLabels` is ordered oldest → newest, matching the order the timeline
 * was built from.
 */
export function generateTimelinePseudocode(
  typeName: string,
  buildLabels: string[],
  timeline: Timeline,
): string {
  const out: string[] = [];
  out.push(`// ${typeName} evolution across ${buildLabels.length} builds`);
  if (buildLabels.length > 0) {
    out.push(`//   ${buildLabels[0]} -> ${buildLabels[buildLabels.length - 1]}`);
  }

  changelog(out, timeline);
  const labels = { from: buildLabels[0]!, to: buildLabels[buildLabels.length - 1]! };
  const codeFields = timeline.fieldHistories.filter((h) => needsCode(h, buildLabels));
  if (codeFields.length > 0) {
    const anyWindows = codeFields.some(
      (h) => absenceWindowConditions(h.presence ?? [], labels).length > 0,
    );
    out.push("");
    out.push(anyWindows ? WINVER_AT_LEAST_AFTER : WINVER_MACRO);
  }
  if (codeFields.length > 0) {
    dispatch(out, buildLabels, codeFields, typeName, labels);
  }
  stableFields(out, timeline, buildLabels);
  return out.join("\n") + "\n";
}

function changelog(out: string[], timeline: Timeline): void {
  for (const t of timeline.transitions) {
    out.push("");
    out.push(`// In ${lastSlugSegment(t.to)}:`);
    for (const c of t.changes) out.push("//   " + describe(c, t));
  }
  if (timeline.transitions.length === 0) {
    out.push("");
    out.push("// No differences across the entire range.");
  }
}

function describe(c: Transition["changes"][number], _t: Transition): string {
  switch (c.kind) {
    case ChangeKind.ADDED:
      return `+ ${c.path} @0x${hex(c.toOffset ?? 0)}`;
    case ChangeKind.REMOVED:
      return `- ${c.path} (was @0x${hex(c.fromOffset ?? 0)})`;
    case ChangeKind.MOVED:
      return `~ ${c.path} moved ${fmtDelta(c.offsetDelta)} (now @0x${hex(c.toOffset ?? 0)})`;
    case ChangeKind.BITFIELD_CHANGED:
      return `~ ${c.path} bitfield ${c.fromType} -> ${c.toType}`;
    case ChangeKind.VALUE_CHANGED:
      return `~ ${c.path} ${c.fromType} -> ${c.toType}`;
    default:
      return (
        `~ ${c.path}: ${c.fromType} -> ${c.toType}` +
        (c.detail != null ? ` (${c.detail})` : "")
      );
  }
}

/** The pseudocode modules share one version parser. */
export { parseVersion };
export type WinVersion = ParsedVersion;

/** The condition for "this version or newer". */
export function winverAtLeast(v: WinVersion): string {
  return `WINVER_AT_LEAST(${v.build}, ${v.ubr})`;
}

/**
 * The condition for "exactly this version". A diff knows two builds and
 * nothing about the range between or beyond them, so equality is the only
 * claim it can make; the timeline, whose thresholds are real change points,
 * uses winverAtLeast instead.
 */
export function winverIs(v: WinVersion): string {
  return `WINVER_IS(${v.build}, ${v.ubr})`;
}

/**
 * The preamble for version-conditional code. Only the macro the document
 * actually uses is emitted: a diff compares two exact builds (WINVER_IS),
 * the timeline and constant generators answer "this version or newer"
 * (WINVER_AT_LEAST) from real change points.
 */
const WINVER_INTRO = [
  "// Compare against the KERNEL's version (build + UBR) — query the",
  "// running ntoskrnl.exe's version resource, not RtlGetVersion: on",
  "// enablement releases (25H2/26H2) the OS reports the enablement line",
  "// (e.g. 26300) while the kernel file stays on the base line (26100).",
  "//   ubr: the kernel version's fourth component (0 when unobtainable",
  "//   — older builds do not always set it)",
].join("\n");

const WINVER_DEFINES = {
  at_least: [
    "#define WINVER_AT_LEAST(b, u) \\",
    "    (buildNumber > (b) || (buildNumber == (b) && ubr >= (u)))",
  ],
  at_least_after: [
    "#define WINVER_AT_LEAST(b, u) \\",
    "    (buildNumber > (b) || (buildNumber == (b) && ubr >= (u)))",
    "#define WINVER_AFTER(b, u) \\",
    "    (buildNumber > (b) || (buildNumber == (b) && ubr > (u)))",
  ],
  is: [
    "#define WINVER_IS(b, u) \\",
    "    (buildNumber == (b) && ubr == (u))",
  ],
} as const;

export function winverMacro(which: keyof typeof WINVER_DEFINES = "at_least"): string {
  return [WINVER_INTRO, ...WINVER_DEFINES[which]].join("\n");
}

/** "this version or newer" — for change points, not for diffs. */
export const WINVER_MACRO = winverMacro("at_least");

/**
 * Conditions for the windows where the corpus does not contain the entity:
 * before its first presence, between presence intervals, and after its last
 * one. Each condition returns true inside the window, where the emitted
 * accessor must answer SIZE_MAX instead of inheriting a layout.
 */
export function absenceWindowConditions(
  spans: Array<{ from: string; to: string }>,
  range: { from: string; to: string } | undefined,
): string[] {
  const out: string[] = [];
  if (spans.length === 0 || range == null) return out;
  const at = (label: string): string => {
    const v = parseVersion(label)!;
    return `${v.build}, ${v.ubr}`;
  };
  const first = spans[0]!;
  if (compareVersions(first.from, range.from) > 0) {
    out.push(`!WINVER_AT_LEAST(${at(first.from)})`);
  }
  for (let i = 1; i < spans.length; i++) {
    out.push(
      `WINVER_AFTER(${at(spans[i - 1]!.to)}) && !WINVER_AT_LEAST(${at(spans[i]!.from)})`,
    );
  }
  const last = spans[spans.length - 1]!;
  if (compareVersions(last.to, range.to) < 0) {
    out.push(`WINVER_AFTER(${at(last.to)})`);
  }
  return out;
}

/** AT_LEAST plus the strict AFTER comparison absence windows need. */
export const WINVER_AT_LEAST_AFTER = winverMacro("at_least_after");

interface Run {
  lo: number;
  hi: number;
  value: number;
}

/** Consecutive builds holding the same value collapse into one run. */
function groupRuns(values: number[]): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < values.length; i++) {
    const last = runs[runs.length - 1];
    if (last && last.value === values[i]) last.hi = i;
    else runs.push({ lo: i, hi: i, value: values[i]! });
  }
  return runs;
}

/**
 * Every branch's lower bound is its run's FIRST version, expressed as
 * "this version or newer" — the branch above covers everything higher, so
 * the bound is exact. No special case for the oldest run, and no
 * unreachable duplicate: the UBR makes same-build-number versions distinct.
 */
function runCondition(run: Run, versions: WinVersion[]): string | null {
  return winverAtLeast(versions[run.lo]!);
}

function fnNameFor(path: string, typeName: string): string {
  const clean = `${typeName}_${path}`.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `${clean || "field"}_offset`;
}

/**
 * A field needs a dispatch function when its offset varies or when its
 * presence has a window inside the range — a constant field that is absent
 * for part of the range still needs SIZE_MAX there.
 */
function needsCode(h: FieldHistory, buildLabels: string[]): boolean {
  if (new Set(h.points.map((p) => p.offset)).size > 1) return true;
  const spans = h.presence ?? [];
  if (spans.length === 0) return false;
  const first = buildLabels[0];
  const last = buildLabels[buildLabels.length - 1];
  if (!first || !last) return false;
  if (spans[0]!.from !== first) return true;
  if (spans[spans.length - 1]!.to !== last) return true;
  return spans.length > 1;
}

function dispatch(
  out: string[],
  buildLabels: string[],
  codeFields: FieldHistory[],
  typeName: string,
  labels: { from: string; to: string },
): void {
  const versions = buildLabels.map(parseVersion);
  if (versions.some((v) => v == null)) {
    out.push("");
    out.push("// Versions could not be parsed from the range; no dispatch emitted.");
    return;
  }
  const vers = versions as WinVersion[];

  for (const m of codeFields) {
    const values = buildLabels.map((label) => offsetAtOrBefore(m.points, label, buildLabels));
    const runs = groupRuns(values);
    const present = runs.filter((r) => r.value >= 0);
    if (present.length === 0) continue;

    out.push("");
    out.push(`// ${typeName}.${m.path}`);
    const fnName = fnNameFor(m.path, typeName);
    out.push(`size_t ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);

    for (const cond of absenceWindowConditions(m.presence ?? [], labels)) {
      out.push(`    if (${cond}) return SIZE_MAX; // absent`);
    }

    if (runs.length === 1) {
      out.push(`    return 0x${hex(runs[0]!.value)}; // constant wherever present`);
      out.push("}");
      continue;
    }

    let first = true;
    for (let r = runs.length - 1; r >= 0; r--) {
      const run = runs[r]!;
      if (run.value < 0) continue; // covered by the fallback
      const cond = runCondition(run, vers);
      if (cond == null) {
        out.push(`    return 0x${hex(run.value)};`);
        continue;
      }
      out.push(`    ${first ? "if" : "else if"} (${cond}) return 0x${hex(run.value)};`);
      first = false;
    }
    if (!first) out.push(`    else return SIZE_MAX; // outside this range`);
    out.push("}");
  }
}

/** A 265-field struct would drown the dispatch; keep the list readable. */
const STABLE_LIST_LIMIT = 30;

function stableFields(out: string[], timeline: Timeline, buildLabels: string[]): void {
  const firstBuild = buildLabels[0];
  const stable = timeline.fieldHistories.filter(
    (h) =>
      h.points.length === 1 &&
      h.points[0]!.offset >= 0 &&
      !needsCode(h, buildLabels),
  );
  if (stable.length === 0) return;
  out.push("");
  out.push(`// Stable across all builds (${stable.length}):`);
  for (const h of stable.slice(0, STABLE_LIST_LIMIT)) {
    const p = h.points[0]!;
    let line = `//   ${lastSegment(h.path)} @0x${hex(p.offset)}`;
    // a field present in the first build was not "added" by this range
    if (h.addedIn != null && h.addedIn !== firstBuild) {
      line += `   // added in ${lastSlugSegment(h.addedIn)}`;
    }
    out.push(line);
  }
  if (stable.length > STABLE_LIST_LIMIT) {
    out.push(`//   … and ${stable.length - STABLE_LIST_LIMIT} more`);
  }
}

/** Offset in effect at `label`: the last point at or before it. */
function offsetAtOrBefore(points: OffsetPoint[], label: string, labels: string[]): number {
  let best = -1;
  for (const p of points) {
    if (!isAfter(p.build, label, labels)) best = p.offset;
  }
  return best;
}

function isAfter(a: string, b: string, labels: string[]): boolean {
  return labels.indexOf(a) > labels.indexOf(b);
}

function fmtDelta(delta: number | undefined): string {
  const d = delta ?? 0;
  return `${d >= 0 ? "+" : ""}${d}`;
}

/** "10.0.28000.3614 (WinBuild…)" -> "10.0.28000.3614" */
export function lastSlugSegment(label: string): string {
  const parts = label.split("/");
  const tail = parts[parts.length - 1]!;
  const paren = tail.indexOf(" (");
  return paren >= 0 ? tail.slice(0, paren) : tail;
}

function hex(n: number): string {
  return n.toString(16);
}

export type { FieldHistory };
