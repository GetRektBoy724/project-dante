import { isPrimitiveIndex, primitiveName, primitiveScalarName } from "./primitives.js";

/**
 * Minimal typeTable row shape (the dump's short-key encoding).
 * k = kind, n = name, s = sizeof, u = underlying type, d = array dims.
 */
export interface TypeTableRow {
  k: string;
  n?: string;
  s?: number;
  u?: number;
  d?: number[];
}

export type TypeTable = Record<string, TypeTableRow>;

/**
 * Resolves a field's declared type index to the display name a consumer
 * shows ("struct _LIST_ENTRY", "ULONG", "VOID*"). Primitives resolve from
 * the CodeView table; stream records from the typeTable (following pointer
 * and modifier chains). Null when unresolvable.
 */
export function typeDisplayName(typeIndex: number, table: TypeTable): string | null {
  if (isPrimitiveIndex(typeIndex)) return primitiveName(typeIndex);
  const row = table[String(typeIndex)];
  if (!row) return null;

  switch (row.k) {
    case "base":
      return row.n ?? null;
    case "pointer": {
      const target = row.u != null ? typeDisplayName(row.u, table) : null;
      return target == null ? null : `${target}*`;
    }
    case "modifier": {
      const inner = row.u != null ? typeDisplayName(row.u, table) : null;
      return inner;
    }
    case "array": {
      const el = row.u != null ? typeDisplayName(row.u, table) : null;
      if (el == null) return null;
      const dims = (row.d ?? []).map((d) => `[${d}]`).join("");
      return `${el}${dims}`;
    }
    case "struct":
    case "union":
    case "enum":
      return row.n ? `${row.k} ${row.n}` : row.k;
    default:
      return row.n ?? null;
  }
}

function isAggregateRow(row: TypeTableRow | undefined): boolean {
  return row != null && (row.k === "struct" || row.k === "union" || row.k === "enum");
}

/** True when the type is a named aggregate (a linkable type page). */
export function isNamedAggregate(typeIndex: number, table: TypeTable): boolean {
  if (isPrimitiveIndex(typeIndex)) return false;
  const row = table[String(typeIndex)];
  return isAggregateRow(row) && typeof row?.n === "string" && row.n.length > 0;
}

/** The canonical type name for linking, or null (primitives/unnamed). */
export function aggregateName(typeIndex: number, table: TypeTable): string | null {
  if (isPrimitiveIndex(typeIndex)) return null;
  const row = table[String(typeIndex)];
  if (!isAggregateRow(row) || !row?.n) return null;
  return row.n;
}

export { primitiveScalarName };
