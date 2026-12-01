import { diff, Change, ChangeKind } from "./TypeDiffer.js";

/**
 * TimelineDiffer — transcription port of the Java reference
 * (java/src/main/java/com/vergiliusproject/api/diff/TimelineDiffer.java, 4 tests).
 * Consecutive pairwise diffs over an ordered build list → per-field offset
 * histories (stable runs collapsed), presence intervals, type changes.
 */

export interface BuildEntry {
  label: string;
  tree: TypeLike | null;
  present: boolean;
}

/** Alias to avoid importing the differ's structural types twice. */
import type { FieldTypeLike, TypeLike } from "./TypeDiffer.js";

export interface Transition {
  from: string;
  to: string;
  changes: Change[];
}

export interface OffsetPoint {
  build: string;
  offset: number;
}

export interface FieldHistory {
  path: string;
  points: OffsetPoint[];
  addedIn: string | null;
  removedIn: string | null;
  typeChanges: Transition[];
}

export interface Timeline {
  transitions: Transition[];
  fieldHistories: FieldHistory[];
}

export function timeline(entries: BuildEntry[]): Timeline {
  const transitions: Transition[] = [];
  const offsets = new Map<string, OffsetPoint[]>();
  const addedIn = new Map<string, string>();
  const removedIn = new Map<string, string>();
  const typeChanges = new Map<string, Transition[]>();

  for (const entry of entries) {
    if (entry.present) {
      collectOffsets(entry.tree, "", entry.label, offsets, addedIn);
      break;
    }
  }

  for (let i = 0; i + 1 < entries.length; i++) {
    const from = entries[i]!;
    const to = entries[i + 1]!;

    const changes = diff(from.tree, to.tree);
    if (changes.length > 0) {
      transitions.push({ from: from.label, to: to.label, changes });
    }

    for (const c of changes) {
      switch (c.kind) {
        case ChangeKind.ADDED:
          addedIn.set(c.path, to.label);
          removedIn.delete(c.path);
          if (c.toOffset != null) {
            push(offsets, c.path, to.label, c.toOffset);
          }
          break;
        case ChangeKind.REMOVED:
          removedIn.set(c.path, to.label);
          addedIn.delete(c.path);
          break;
        case ChangeKind.MOVED:
          if (c.toOffset != null) push(offsets, c.path, to.label, c.toOffset);
          break;
        default:
          pushTr(typeChanges, c.path, { from: from.label, to: to.label, changes: [c] });
      }
    }
  }

  const fieldHistories: FieldHistory[] = [];
  for (const [path, points] of offsets) {
    fieldHistories.push({
      path,
      points: collapse(points),
      addedIn: addedIn.get(path) ?? null,
      removedIn: removedIn.get(path) ?? null,
      typeChanges: typeChanges.get(path) ?? [],
    });
  }
  fieldHistories.sort((a, b) => a.path.localeCompare(b.path));

  return { transitions, fieldHistories };
}

function push(map: Map<string, OffsetPoint[]>, path: string, build: string, offset: number): void {
  let list = map.get(path);
  if (!list) {
    list = [];
    map.set(path, list);
  }
  list.push({ build, offset });
}

function pushTr(map: Map<string, Transition[]>, path: string, t: Transition): void {
  let list = map.get(path);
  if (!list) {
    list = [];
    map.set(path, list);
  }
  list.push(t);
}

function collapse(points: OffsetPoint[]): OffsetPoint[] {
  const out: OffsetPoint[] = [];
  for (const p of points) {
    if (out.length === 0 || out[out.length - 1]!.offset !== p.offset) {
      out.push(p);
    }
  }
  return out;
}

function collectOffsets(
  tree: TypeLike | null,
  path: string,
  build: string,
  offsets: Map<string, OffsetPoint[]>,
  addedIn: Map<string, string>,
): void {
  if (tree == null || tree.fields == null) return;
  for (const f of tree.fields) {
    const fieldPath = path + (f.name ?? "<anon>");
    push(offsets, fieldPath, build, f.offset);
    addedIn.set(fieldPath, build);
    const t = f.type;
    if (t != null && t.name == null && t.fields != null) {
      collectOffsets(t, fieldPath + ".", build, offsets, addedIn);
    }
  }
}
