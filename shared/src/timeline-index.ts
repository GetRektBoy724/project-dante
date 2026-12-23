import { parseVersion, compareVersions } from "./version.js";
import { ChangeKind, type Change } from "./diff/TypeDiffer.js";
import {
  winverAtLeast,
  WINVER_MACRO,
  WINVER_AT_LEAST_AFTER,
  absenceWindowConditions,
} from "./diff/TimelinePseudocode.js";
import type { PresenceInterval } from "./schema/rva-index.js";

/**
 * Timeline index: one type's layout history as CHANGE POINTS.
 *
 * A build whose layout equals the previous state's is not stored — it
 * inherits. That is what makes an unbounded range affordable: measured over
 * the whole corpus, 2,270 types produced 2,840 change points (1.3 per type),
 * so 78 builds of _EPROCESS fit in 6 states.
 *
 * This is also faithful: building fieldHistories from an index gives
 * byte-identical output to walking every full dump.
 */

export interface TimelineState {
  /** First build this layout applies to; it holds until the next state. */
  from: string;
  sizeof: number;
  /** Member name -> byte offset from the start of the type. */
  fields: Record<string, number>;
  /**
   * Member name -> the type it declares, for members that are NAMED
   * aggregates ("struct _KPROCESS"). Only those can be descended into, so
   * only those are stored: 13% of members, +37% on a state.
   */
  types?: Record<string, string>;
  /**
   * Bitfield placement: member name -> bit position and width within the
   * shared storage unit. Only present when the build's dump recorded
   * positions (pre-position dumps omit the map entirely, and a transition
   * whose two states disagree about measurement never claims a bitfield
   * change from the unmeasured side).
   */
  bitfields?: Record<string, { position: number; width: number }>;
}

export interface TimelineIndex {
  type: string;
  binary: string;
  arch: string;
  states: TimelineState[];
  /**
   * Observed builds where the type exists — merged across contiguous builds,
   * never across a gap. Absence from the corpus is first-class: emitting an
   * accessor for a build in a gap would present an inherited layout as
   * observed (the F1 defect). Optional for indexes built before the format
   * gained it.
   */
  presence?: PresenceInterval[];
}

/** A member's layout signature, for detecting a change point. */
export function layoutSignature(state: {
  sizeof: number;
  fields: Record<string, number>;
  types?: Record<string, string>;
  bitfields?: Record<string, { position: number; width: number }>;
}): string {
  const names = Object.keys(state.fields).sort();
  const fields = names.map((n) => `${n}=${state.fields[n]}`).join(",");
  // a member's declared type changing is a layout change too, and it is what
  // makes nested paths resolvable
  const types = state.types
    ? Object.keys(state.types).sort().map((n) => `${n}:${state.types![n]}`).join(",")
    : "";
  // bitfield placement rides in the signature: a member shifting to a
  // different bit position is a layout change the fields string cannot see
  // (every member of a run shares the storage unit's byte offset)
  const bitfields = state.bitfields
    ? Object.keys(state.bitfields)
        .sort()
        .map((n) => `${n}:${state.bitfields![n]!.position}+${state.bitfields![n]!.width}`)
        .join(",")
    : "";
  return `${state.sizeof}|${fields}|${types}|${bitfields}`;
}

/**
 * Appends `next` as a change point only when its layout differs from the
 * last stored state. Returns whether the index changed.
 */
export function appendState(index: TimelineIndex, next: TimelineState): boolean {
  const last = index.states[index.states.length - 1];
  if (last && layoutSignature(last) === layoutSignature(next)) return false;
  index.states.push(next);
  return true;
}

/**
 * Records `build` as observed for the type. `previousBuild` is the corpus
 * predecessor (null for the first build).
 *
 * The predecessor may be ANY build already inside an interval — not just the
 * last one. MSU delta recovery ingests builds out of chronological order:
 * a build wedged between two already-covered ones arrives when the last
 * interval covers a much newer version. Searching only the tail (the old
 * behavior) opened a spurious single-build interval there, corrupting the
 * list into overlapping, unsorted spans that emitted impossible absence
 * windows ("after 28000 but before 17763").
 */
export function extendPresence(
  presence: PresenceInterval[],
  build: string,
  previousBuild: string | null,
): PresenceInterval[] {
  for (const span of presence) {
    if (compareVersions(span.from, build) <= 0 && compareVersions(build, span.to) <= 0) {
      return presence;
    }
  }
  if (previousBuild != null) {
    for (const span of presence) {
      const covers =
        compareVersions(span.from, previousBuild) <= 0 &&
        compareVersions(span.to, previousBuild) >= 0;
      if (covers) {
        if (compareVersions(build, span.from) < 0) span.from = build;
        if (compareVersions(build, span.to) > 0) span.to = build;
        return presence;
      }
    }
  }
  presence.push({ from: build, to: build });
  presence.sort((a, b) => compareVersions(a.from, b.from));
  return presence;
}

/** Presence intervals clipped to [from, to]. */
export function presenceInRange(
  presence: PresenceInterval[],
  from: string,
  to: string,
): PresenceInterval[] {
  const out: PresenceInterval[] = [];
  for (const p of presence) {
    if (compareVersions(p.to, from) < 0 || compareVersions(p.from, to) > 0) continue;
    out.push({
      from: compareVersions(p.from, from) < 0 ? from : p.from,
      to: compareVersions(p.to, to) > 0 ? to : p.to,
    });
  }
  return out;
}

/** The state in effect at `build` (the last one at or before it). */
export function stateAt(index: TimelineIndex, build: string): TimelineState | null {
  const order = index.states.map((s) => s.from);
  const i = order.indexOf(build);
  if (i >= 0) return index.states[i]!;
  // build not itself a change point: inherit the newest state before it
  let best: TimelineState | null = null;
  for (const s of index.states) {
    if (compareVersions(s.from, build) <= 0) best = s;
  }
  return best;
}

/** Builds covered by the index, in version order (change points only). */
export function stateBuilds(index: TimelineIndex): string[] {
  return index.states.map((s) => s.from);
}

/**
 * The states that apply within [from, to], in version order. The first entry
 * may start before `from` — it is the layout in effect when the range opens.
 */
export function statesInRange(index: TimelineIndex, from: string, to: string): TimelineState[] {
  const out: TimelineState[] = [];
  for (const s of index.states) {
    if (compareVersions(s.from, to) > 0) break;
    out.push(s);
  }
  // drop trailing states that end before `from` but keep the one covering it
  const covering = out.filter((s) => compareVersions(s.from, from) <= 0);
  const after = out.filter((s) => compareVersions(s.from, from) > 0);
  return covering.length > 0 ? [covering[covering.length - 1]!, ...after] : after;
}

/** Field names to report: the requested whitelist, or every field present. */
export function selectFields(
  states: TimelineState[],
  fields: string[] | null,
): string[] {
  // null means "no whitelist given" (every field); an empty array means the
  // caller whitelisted only nested paths, so the type's own members are NOT
  // wanted
  if (fields != null) return [...new Set(fields)];
  const all = new Set<string>();
  for (const s of states) for (const n of Object.keys(s.fields)) all.add(n);
  return [...all].sort();
}

/**
 * Resolves "Pcb.DirectoryTableBase" against a type's states by walking each
 * segment's type name into its own index. Returns per-segment absolute
 * offsets for each state, or null when a segment does not resolve.
 *
 * Offsets accumulate: the reported value is absolute from the ROOT type,
 * which is the number worth hardcoding.
 */
export function resolveNestedPath(
  indexes: Map<string, TimelineIndex>,
  rootType: string,
  path: string[],
): Array<number | null> | null {
  const root = indexes.get(rootType);
  if (!root) return null;

  // resolve per ROOT STATE, and look the nested offset up by BUILD: a nested
  // type has its own change points, so its states do not line up with the
  // root's by position (a 7-state root can contain a 3-state member).
  const totals: Array<number | null> = [];

  for (const rootState of root.states) {
    let typeName = rootType;
    let build = rootState.from;
    let total: number | null = 0;

    for (let i = 0; i < path.length; i++) {
      const segment = path[i]!;
      const idx = indexes.get(typeName);
      if (!idx) { total = null; break; }

      const state = stateAt(idx, build);
      if (!state) { total = null; break; }

      const offset = state.fields[segment];
      if (offset == null) { total = null; break; }
      total += offset;

      if (i === path.length - 1) break;

      const nextName = state.types?.[segment];
      if (!nextName) { total = null; break; }
      typeName = nextName;
    }

    totals.push(total);
  }

  return totals;
}

export interface IndexedHistory {
  path: string;
  /** Offset per state, oldest -> newest; null when the field is absent. */
  points: Array<{ build: string; offset: number | null }>;
}

/** Per-field offset points across the states in range. */
export function fieldHistoriesFromStates(
  states: TimelineState[],
  fields: string[],
): IndexedHistory[] {
  return fields.map((path) => ({
    path,
    points: states.map((s) => ({
      build: s.from,
      offset: s.fields[path] ?? null,
    })),
  }));
}

export interface IndexedTransition {
  from: string;
  to: string;
  changes: Change[];
}

/**
 * Pairwise changes between consecutive layout states — the same table the
 * diff view shows, derived from the index instead of walking builds.
 *
 * Offsets give ADDED / REMOVED / MOVED; the states' types map gives
 * TYPE_CHANGED for members that are named aggregates. A member whose type is
 * a base (ULONG, a pointer) is not in the map, so a base-to-base retype is
 * not reported — a documented limit, stated in the response rather than
 * silently omitted.
 */
export function transitionsFromStates(states: TimelineState[]): IndexedTransition[] {
  const out: IndexedTransition[] = [];
  for (let i = 0; i + 1 < states.length; i++) {
    const from = states[i]!;
    const to = states[i + 1]!;
    const changes: Change[] = [];

    for (const [name, offset] of Object.entries(from.fields)) {
      const next = to.fields[name];
      if (next == null) {
        changes.push({
          path: name,
          kind: ChangeKind.REMOVED,
          fromOffset: offset,
        });
        continue;
      }
      if (next !== offset) {
        changes.push({
          path: name,
          kind: ChangeKind.MOVED,
          fromOffset: offset,
          toOffset: next,
          offsetDelta: next - offset,
        });
      }
      // A member can keep its offset and change what it IS — _KMUTANT
      // becoming _EX_PUSH_LOCK at the same address is a locking change a
      // driver must know about, and an offset-only comparison cannot see it.
      // The types map is built from aggregates, so a base-type slot is
      // absent on both sides and compares equal; that noise is excluded by
      // construction, not by a filter here.
      const fromType = from.types?.[name];
      const toType = to.types?.[name];
      if (fromType != null || toType != null) {
        if (fromType !== toType) {
          changes.push({
            path: name,
            kind: ChangeKind.TYPE_CHANGED,
            fromOffset: offset,
            toOffset: next,
            fromType,
            toType,
            detail: `${fromType ?? "(untyped)"} -> ${toType ?? "(untyped)"}`,
          });
        }
      }
    }
    for (const [name, offset] of Object.entries(to.fields)) {
      if (from.fields[name] == null) {
        changes.push({ path: name, kind: ChangeKind.ADDED, toOffset: offset });
      }
    }

    // bitfield placement: width and position within the shared storage
    // unit. The offset compare above sees only the unit's byte offset —
    // every member of a bitfield run shares it — so a placement change is
    // invisible there. Compared only when both states measured bitfields:
    // an unmeasured side (a pre-position state) cannot claim a change.
    if (from.bitfields != null && to.bitfields != null) {
      const names = new Set([
        ...Object.keys(from.bitfields),
        ...Object.keys(to.bitfields),
      ]);
      for (const name of names) {
        const a = from.bitfields[name];
        const b = to.bitfields[name];
        if (a != null && b != null && a.position === b.position && a.width === b.width) continue;
        const bits = (x?: { position: number; width: number }): string =>
          x == null ? "not a bitfield" : `bits ${x.position}-${x.position + x.width - 1}`;
        changes.push({
          path: name,
          kind: ChangeKind.BITFIELD_CHANGED,
          fromOffset: from.fields[name],
          toOffset: to.fields[name],
          fromType: bits(a),
          toType: bits(b),
          detail: `${bits(a)} -> ${bits(b)}`,
        });
      }
    }

    if (changes.length > 0) {
      changes.sort((a, b) => a.path.localeCompare(b.path));
      out.push({ from: from.from, to: to.from, changes });
    }
  }
  return out;
}

/**
 * Pseudocode for an index-backed timeline: one branch per state, newest
 * first — the shape a long history actually collapses to. Absence windows
 * (the corpus does not contain the type there) return SIZE_MAX before any
 * layout claim is made.
 */
export function generateIndexPseudocode(
  typeName: string,
  states: TimelineState[],
  fields: string[],
  range?: { from: string; to: string; builds?: number },
  presence?: PresenceInterval[],
): string {
  // bitfield placement lookup per field per state: the accessor comment
  // carries the storage-unit bit range, which the C declaration cannot
  const placement = (path: string, state: TimelineState): { position: number; width: number } | null =>
    state.bitfields?.[path] ?? null;
  const out: string[] = [];
  out.push(`// ${typeName} evolution across ${states.length} layout state(s)`);
  if (range) {
    // the header describes what was ASKED FOR, not the last change point:
    // states are change points, so the newest one starts before the range end
    const builds = range.builds != null ? `, ${range.builds} builds` : "";
    out.push(`//   range: ${range.from} -> ${range.to}${builds}`);
  } else if (states.length > 0) {
    out.push(`//   ${states[0]!.from} -> ${states[states.length - 1]!.from}`);
  }
  const windows = absenceWindowConditions(presence ?? [], range);
  // the macros are only needed when a field varies or an absence window exists
  const anyVaries = fields.some((path) => {
    const values = states.map((s) => s.fields[path] ?? null);
    return values.some((v) => v !== values[0]);
  });
  if (anyVaries || windows.length > 0) {
    out.push("");
    out.push(windows.length > 0 ? WINVER_AT_LEAST_AFTER : WINVER_MACRO);
  }

  for (const path of fields) {
    const values = states.map((s) => s.fields[path] ?? null);
    if (values.every((v) => v === null)) {
      out.push("");
      out.push(`// ${typeName}.${path}: not present in this range`);
      continue;
    }

    const fnName = `${typeName}_${path}`.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") + "_offset";
    out.push("");
    out.push(`// ${typeName}.${path}`);
    out.push(`size_t ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);
    for (const cond of windows) {
      out.push(`    if (${cond}) return SIZE_MAX; // absent`);
    }

    // Collapse adjacent states into runs. A run breaks on an OFFSET change
    // — and, for a bitfield member with measured placement, also on a BITS
    // change: two members of one storage unit share the byte offset, so a
    // position-only shift is invisible to the offset compare, yet changes
    // what the accessor must extract.
    const runs: Array<{ lo: number; value: number | null }> = [];
    values.forEach((v, i) => {
      const last = runs[runs.length - 1];
      if (last) {
        const prevPlacement = placement(path, states[last.lo]!);
        const thisPlacement = placement(path, states[i]!);
        const bitsChanged =
          (prevPlacement?.position !== thisPlacement?.position) ||
          (prevPlacement?.width !== thisPlacement?.width);
        if (last.value === v && !bitsChanged) return;
      }
      runs.push({ lo: i, value: v });
    });

    if (runs.length === 1) {
      const v = runs[0]!.value;
      out.push(`    return ${v == null ? "SIZE_MAX" : `0x${v.toString(16)}`}; // constant across this range`);
      out.push("}");
      continue;
    }
    let first = true;
    for (let r = runs.length - 1; r >= 0; r--) {
      const run = runs[r]!;
      const version = parseVersion(states[run.lo]!.from);
      const cond = version ? winverAtLeast(version) : null;
      // the storage-unit byte offset plus the bits this run's placement
      // occupies: both numbers the accessor needs together
      const bits = placement(path, states[run.lo]!);
      const bitsNote = run.value != null && bits != null
        ? ` /* bits ${bits.position}-${bits.position + bits.width - 1} */`
        : "";
      const body = run.value == null ? "return SIZE_MAX; // not present" : `return 0x${run.value.toString(16)};${bitsNote}`;
      if (cond == null) {
        out.push(`    ${body}`);
        continue;
      }
      out.push(`    ${first ? "if" : "else if"} (${cond}) ${body}`);
      first = false;
    }
    if (!first) out.push(`    else return SIZE_MAX; // before this range`);
    out.push("}");
  }
  return out.join("\n") + "\n";
}
