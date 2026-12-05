import { diff, Change, ChangeKind } from "./TypeDiffer.js";

/**
 * TimelineDiffer — port of the Java reference
 * (java/src/main/java/com/vergiliusproject/api/diff/TimelineDiffer.java).
 * Consecutive pairwise diffs over an ordered build list → the changelog and
 * per-field type-change notes.
 *
 * Offsets and presence are read from each PRESENT build's own tree, not from
 * the pairwise deltas: a whole-type ADD/REMOVE emits only one TYPE_CHANGED
 * change, so delta bookkeeping loses movement across an absence gap and
 * cannot represent presence (F1). The delta walk still drives the changelog.
 */

export interface BuildEntry {
  label: string;
  tree: TypeLike | null;
  present: boolean;
}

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

export interface FieldPresence {
  from: string;
  to: string;
}

export interface FieldHistory {
  path: string;
  points: OffsetPoint[];
  /** Builds where the field exists — never merged across a gap. */
  presence?: FieldPresence[];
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
  const fields = new Map<string, FieldHistory>();
  const added = new Set<string>();
  const typeChanges = new Map<string, Transition[]>();

  for (let i = 0; i + 1 < entries.length; i++) {
    const from = entries[i]!;
    const to = entries[i + 1]!;

    const changes = diff(from.tree, to.tree);
    if (changes.length > 0) {
      transitions.push({ from: from.label, to: to.label, changes });
    }
    for (const c of changes) {
      if (
        c.kind !== ChangeKind.ADDED &&
        c.kind !== ChangeKind.REMOVED &&
        c.kind !== ChangeKind.MOVED
      ) {
        pushTr(typeChanges, c.path, { from: from.label, to: to.label, changes: [c] });
      }
    }
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (!entry.present) continue;
    const prevLabel = i > 0 ? entries[i - 1]!.label : null;
    walkFields(entry.tree, "", (path, offset) => {
      let h = fields.get(path);
      if (!h) {
        h = { path, points: [], presence: [], addedIn: null, removedIn: null, typeChanges: [] };
        fields.set(path, h);
      }
      const lastPoint = h.points[h.points.length - 1];
      if (!lastPoint || lastPoint.offset !== offset) h.points.push({ build: entry.label, offset });
      if (!added.has(path)) {
        h.addedIn = entry.label;
        added.add(path);
      }
      const span = h.presence![h.presence!.length - 1];
      if (span && prevLabel != null && span.to === prevLabel) span.to = entry.label;
      else h.presence!.push({ from: entry.label, to: entry.label });
    });
  }

  const lastEntry = entries[entries.length - 1]?.label ?? null;
  for (const h of fields.values()) {
    h.typeChanges = typeChanges.get(h.path) ?? [];
    const lastSpan = h.presence![h.presence!.length - 1]!;
    if (lastEntry != null && lastSpan.to !== lastEntry) {
      const at = entries.findIndex((e) => e.label === lastSpan.to);
      h.removedIn = at >= 0 && at + 1 < entries.length ? entries[at + 1]!.label : null;
    }
  }

  const fieldHistories = [...fields.values()].sort((a, b) => a.path.localeCompare(b.path));
  return { transitions, fieldHistories };
}

function walkFields(
  tree: TypeLike | null,
  path: string,
  visit: (path: string, offset: number) => void,
): void {
  if (tree == null || tree.fields == null) return;
  for (const f of tree.fields) {
    const fieldPath = path + (f.name ?? "<anon>");
    visit(fieldPath, f.offset);
    const t: FieldTypeLike["type"] | undefined = f.type;
    if (t != null && t.name == null && t.fields != null) {
      walkFields(t, fieldPath + ".", visit);
    }
  }
}

function pushTr(map: Map<string, Transition[]>, path: string, t: Transition): void {
  let list = map.get(path);
  if (!list) {
    list = [];
    map.set(path, list);
  }
  list.push(t);
}
