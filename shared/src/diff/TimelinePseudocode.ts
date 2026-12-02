import { ChangeKind } from "./TypeDiffer.js";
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
  if (timeline.fieldHistories.some((h) => h.points.length > 1)) {
    dispatch(out, buildLabels, timeline);
  }
  stableFields(out, timeline, buildLabels[0]);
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

/**
 * Newest build first, so the first branch is `if` and the rest `else if` —
 * the shape someone would actually write.
 */
function dispatch(out: string[], buildLabels: string[], timeline: Timeline): void {
  out.push("");
  const movers = timeline.fieldHistories.filter(
    (h) => h.points.length > 1 && h.removedIn == null,
  );
  let first = true;

  for (const label of [...buildLabels].reverse()) {
    const body: string[] = [];
    for (const m of movers) {
      const offset = offsetAtOrBefore(m.points, label, buildLabels);
      const notYetAdded =
        m.addedIn == null || !isAfter(m.addedIn, label, buildLabels);
      if (offset >= 0 && notYetAdded) {
        const last = lastSegment(m.path);
        body.push(
          `    ${camel(last)} = *(typeof(${last})*)(base + 0x${hex(offset)});`,
        );
      }
    }
    if (body.length === 0) continue;
    if (first) {
      out.push(`if (build == ${label}) {`);
      first = false;
    } else {
      // "} else if (…) {" on one line, as the reference emits
      out[out.length - 1] += ` else if (build == ${label}) {`;
    }
    out.push(...body);
    out.push("}");
  }
}

/** A 265-field struct would drown the dispatch; keep the list readable. */
const STABLE_LIST_LIMIT = 30;

function stableFields(out: string[], timeline: Timeline, firstBuild: string | undefined): void {
  const stable = timeline.fieldHistories.filter(
    (h) => h.points.length === 1 && h.removedIn == null,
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
