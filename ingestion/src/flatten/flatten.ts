import type { FieldRef, TypeNode, VergilizedDb } from "../vergilize/vergilize.js";
import { resolveType } from "../vergilize/vergilize.js";
import type { PdbEnvelope, Record as PdbRecord } from "@dante/shared";

/**
 * Flatten: native tree → Vergilius dump shape (the YAML-compatible row
 * model: types[{name, id, kind, sizeof, data[{name, id, offset, ordinal}]}]).
 *
 * RENDERING PASS ONLY — never invoked at parse time. Vergilize produces the
 * native tree (true nesting, real bitfields); flatten emits the Vergilius-
 * compatible shape from it. The type system enforces the direction: flatten
 * consumes TypeNode, never Record.
 */

export interface FlatField {
  name: string;
  id: number;
  offset: number;
  ordinal: number;
  bitfieldWidth?: number;
  /** LF_BITFIELD position: the member's bit offset within its storage
   *  unit. Absent on non-bitfield members and pre-position entries. */
  bitfieldPosition?: number;
  storageOffset?: number;
  nested?: {
    kind: "struct" | "union";
    sizeof: number;
    data: FlatField[];
  };
}

export interface FlatType {
  name: string;
  id: number;
  kind: "struct" | "union" | "enum" | "base" | "pointer" | "array";
  sizeof: number;
  isConst?: boolean;
  isVolatile?: boolean;
  data: FlatField[];
  constants?: { name: string; value: number | bigint }[];
}

const AGGREGATE_KINDS = new Set(["struct", "union", "enum"]);

/** Flattens the ROOT type named `name` (per the fwd-canonical table) into dump shape. */
export function flattenType(db: VergilizedDb, envelope: PdbEnvelope, name: string): FlatType | null {
  const ti = db.byName.get(name);
  if (ti === undefined) return null;
  const node = db.nodes.get(ti);
  if (!node) return null;
  return flattenNode(db, envelope, node, new Map(envelope.records.map((r) => [r.typeIndex, r] as const)));
}

function flattenNode(
  db: VergilizedDb,
  envelope: PdbEnvelope,
  node: TypeNode,
  records: Map<number, PdbRecord>,
): FlatType {
  const kind = AGGREGATE_KINDS.has(node.kind)
    ? (node.kind as "struct" | "union" | "enum")
    : (node.kind as "base" | "pointer" | "array");

  const flat: FlatType = {
    name: node.name ?? "",
    id: node.typeIndex ?? 0,
    kind,
    sizeof: node.sizeof ?? 0,
    data:
      kind === "enum" && node.constants != null
        ? // Vergilius YAML shape: enum constants are data rows where the
          // offset column carries the constant's VALUE and id carries the
          // underlying type's index.
          node.constants.map((c, i) => ({
            name: c.name,
            // Vergilius shape: enum constant rows carry the UNDERLYING
            // type's index, not the enum's own
            id: underlyingIndexOf(db, envelope, node) ?? node.typeIndex ?? 0,
            offset: Number(c.value),
            ordinal: i,
          }))
        : node.fields.map((f, i) => flattenField(db, envelope, f, i, records)),
  };
  if (node.constants != null) {
    flat.constants = node.constants.map((c) => ({ name: c.name, value: c.value }));
  }
  return flat;
}

function underlyingIndexOf(
  db: VergilizedDb,
  envelope: PdbEnvelope,
  node: TypeNode,
): number | null {
  if (node.underlyingTypeIndex != null) return node.underlyingTypeIndex;
  const rec = envelope.records.find((r) => r.typeIndex === node.typeIndex);
  return rec?.underlying_type ?? null;
}

function flattenField(
  db: VergilizedDb,
  envelope: PdbEnvelope,
  f: FieldRef,
  ordinal: number,
  records: Map<number, PdbRecord>,
): FlatField {
  const out: FlatField = {
    name: f.name ?? `__unnamed@+${ordinal}`,
    id: f.typeIndex,
    offset: f.offset,
    ordinal,
  };
  if (f.bitfieldWidth != null) {
    out.bitfieldWidth = f.bitfieldWidth;
    out.bitfieldPosition = f.bitfieldPosition;
    out.storageOffset = f.storageOffset ?? f.offset;
  }
  // An anonymous struct/union declared inline is dropped as a published type
  // (it has no name), so its members are carried here instead. Without them
  // a path through the member has nowhere to go.
  const target = resolveType(db, envelope, f.typeIndex, records);
  if (target && (target.kind === "struct" || target.kind === "union") && isAnonymous(target.name)) {
    out.nested = {
      kind: target.kind,
      sizeof: target.sizeof,
      data: target.fields.map((nf, ni) => flattenField(db, envelope, nf, ni, records)),
    };
  }
  return out;
}

/**
 * True for compiler-generated names: bare "<unnamed-tag>" (kernel PDBs) or
 * scoped "_SCOPE::<unnamed-type-u>" (C++ compiland PDBs like win32k) — the
 * angle bracket is in the final path segment, not necessarily at position 0.
 */
export function isAnonymous(name: string | null): boolean {
  if (name == null) return true;
  const segment = name.slice(name.lastIndexOf(":") + 1);
  return segment.startsWith("<");
}

/**
 * Produces the full dump types array — ONE entry per type name: the record
 * vergilize's byName table canonicalized (last definition wins, the linker-
 * chosen TPI order). The TPI stream carries multiple same-name definitions
 * across compilation units; emitting them all duplicates names and lets
 * consumers pick a stale stub. The canonical filter guarantees the types
 * array and the REF nodes agree on which definition is authoritative.
 */
export function flattenAll(db: VergilizedDb, envelope: PdbEnvelope): FlatType[] {
  const out: FlatType[] = [];
  const records = new Map(envelope.records.map((r) => [r.typeIndex, r] as const));
  for (const r of envelope.records) {
    if (!AGGREGATE_KINDS.has(r.kind) || r.forwardDecl) continue;
    const node = db.nodes.get(r.typeIndex);
    if (!node || node.name == null) continue;
    // compiler-generated anonymous types are not published types
    if (isAnonymous(node.name)) continue;
    if (db.byName.get(node.name) !== r.typeIndex) continue; // canonical only
    out.push(flattenNode(db, envelope, node, records));
  }
  return out;
}
