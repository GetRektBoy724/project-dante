import { typeDisplayName, type TypeTable } from "./typerefs.js";

/**
 * Field-path resolution and diffing.
 *
 * A spec names a type and a member path into it:
 *   "_EPROCESS.UniqueProcessId"
 *   "_EPROCESS.Pcb.DirectoryTableBase"
 *
 * The dump stores each member's offset RELATIVE to its containing type, so a
 * nested path needs the offsets accumulated: the absolute offset is what a
 * developer hardcodes.
 */

export interface DumpField {
  name: string;
  id: number;
  offset: number;
  ordinal: number;
  bitfieldWidth?: number;
  storageOffset?: number;
}

export interface DumpTypeLike {
  name: string;
  id: number;
  kind: string;
  sizeof: number;
  data: DumpField[];
}

export interface FieldDump {
  types: DumpTypeLike[];
  typeTable: TypeTable;
}

export interface ResolvedField {
  /** Root type name as given in the spec. */
  type: string;
  /** The member path below the root ("Pcb.DirectoryTableBase"). */
  fieldPath: string;
  /** Offset from the start of the ROOT type — the hardcodable value. */
  absoluteOffset: number;
  /** Declared type of the leaf member, as displayed ("struct _KPROCESS"). */
  typeName: string | null;
  bitfieldWidth?: number;
}

export type FieldPathChangeKind =
  | "MOVED"
  | "UNCHANGED"
  | "TYPE_CHANGED"
  | "ADDED"
  | "REMOVED"
  | "UNRESOLVED";

export interface FieldPathChange {
  spec: string;
  kind: FieldPathChangeKind;
  type: string;
  fieldPath: string;
  fromOffset?: number;
  toOffset?: number;
  offsetDelta?: number;
  fromType?: string | null;
  toType?: string | null;
  bitfieldWidth?: number;
  detail?: string;
}

function splitSpec(spec: string): { typeName: string; path: string[] } | null {
  const parts = spec.trim().split(".").filter((p) => p.length > 0);
  if (parts.length < 2) return null;
  return { typeName: parts[0]!, path: parts.slice(1) };
}

/**
 * Resolves a field spec to its absolute offset. Returns a reason instead of
 * throwing: a wrong path in a whitelist should be reported, not fail the run.
 */
export function resolveFieldPath(
  dump: FieldDump,
  spec: string,
): { resolved?: ResolvedField; error?: string } {
  const parsed = splitSpec(spec);
  if (!parsed) return { error: "spec must be <type>.<field>[.<field>…]" };
  const { typeName, path } = parsed;

  const byName = new Map(dump.types.map((t) => [t.name, t] as const));
  let current = byName.get(typeName);
  if (!current) return { error: `type ${typeName} not in this build` };

  let absolute = 0;
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!;
    const row = current.data.find((f) => f.name === segment);
    if (!row) return { error: `no field ${segment} in ${current.name}` };

    absolute += row.offset;
    const isLeaf = i === path.length - 1;
    if (isLeaf) {
      return {
        resolved: {
          type: typeName,
          fieldPath: path.join("."),
          absoluteOffset: absolute,
          typeName: typeDisplayName(row.id, dump.typeTable),
          bitfieldWidth: row.bitfieldWidth,
        },
      };
    }

    // descend: only named aggregates can be addressed by name
    const nextName = dump.typeTable[String(row.id)]?.n;
    if (!nextName) {
      return {
        error: `${segment} is not a named aggregate; cannot descend into ${path[i + 1]}`,
      };
    }
    const next = byName.get(nextName);
    if (!next) return { error: `nested type ${nextName} not published in this build` };
    current = next;
  }

  return { error: "empty path" };
}

/** Diffs the requested field paths between two builds. */
export function diffFieldPaths(
  from: FieldDump,
  to: FieldDump,
  specs: string[],
): FieldPathChange[] {
  return specs.map((spec): FieldPathChange => {
    const a = resolveFieldPath(from, spec);
    const b = resolveFieldPath(to, spec);
    const type = spec.trim().split(".")[0] ?? spec;
    const fieldPath = spec.trim().split(".").slice(1).join(".");

    if (!a.resolved && !b.resolved) {
      return {
        spec, kind: "UNRESOLVED", type, fieldPath,
        detail: a.error ?? b.error,
      };
    }
    if (!a.resolved && b.resolved) {
      return {
        spec, kind: "ADDED", type, fieldPath,
        toOffset: b.resolved.absoluteOffset,
        toType: b.resolved.typeName,
        bitfieldWidth: b.resolved.bitfieldWidth,
      };
    }
    if (a.resolved && !b.resolved) {
      return {
        spec, kind: "REMOVED", type, fieldPath,
        fromOffset: a.resolved.absoluteOffset,
        fromType: a.resolved.typeName,
        bitfieldWidth: a.resolved.bitfieldWidth,
        detail: b.error,
      };
    }

    const fa = a.resolved!;
    const fb = b.resolved!;
    if (fa.absoluteOffset !== fb.absoluteOffset) {
      return {
        spec, kind: "MOVED", type, fieldPath,
        fromOffset: fa.absoluteOffset,
        toOffset: fb.absoluteOffset,
        offsetDelta: fb.absoluteOffset - fa.absoluteOffset,
        fromType: fa.typeName,
        toType: fb.typeName,
        bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth,
      };
    }
    if (fa.typeName !== fb.typeName) {
      return {
        spec, kind: "TYPE_CHANGED", type, fieldPath,
        fromOffset: fa.absoluteOffset,
        toOffset: fb.absoluteOffset,
        fromType: fa.typeName,
        toType: fb.typeName,
        bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth,
      };
    }
    return {
      spec, kind: "UNCHANGED", type, fieldPath,
      fromOffset: fa.absoluteOffset,
      toOffset: fb.absoluteOffset,
      offsetDelta: 0,
      fromType: fa.typeName,
      toType: fb.typeName,
      bitfieldWidth: fb.bitfieldWidth ?? fa.bitfieldWidth,
    };
  });
}
