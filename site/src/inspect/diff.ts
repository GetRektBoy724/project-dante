/**
 * Diff a type decoded locally (the pure barrel's `FlatType`) against the
 * same type in a matched corpus build, through the shared `TypeDiffer`.
 *
 * Both sides must spell member types the same way or every field would read
 * as TYPE_CHANGED: named aggregates become REF nodes on both sides (the
 * G-diff rule in `DumpAdapter`), and everything else is a base leaf. The
 * local side resolves its raw type indices through the vergilized db.
 */
import { diff, type Change, type FieldTypeLike, type TypeLike } from "@dante/shared";
import type { flattenAll, vergilize } from "@dante/ingestion/pure";
import type { PdbEnvelope } from "@dante/shared";

// the barrel exports the functions, not their parameter or return types
type VergilizedDb = ReturnType<typeof vergilize>;
export type FlatType = ReturnType<typeof flattenAll>[number];
type FlatField = FlatType["data"][number];

type Resolve = (typeIndex: number) => TypeLike;

const AGGREGATES = new Set(["struct", "union", "enum"]);

/** Resolves a local member's type index the way `DumpAdapter` resolves a dump's. */
export function localResolver(db: VergilizedDb, envelope: Pick<PdbEnvelope, "records">): Resolve {
  const records = new Map(envelope.records.map((r) => [r.typeIndex, r] as const));
  const resolve = (ti: number): TypeLike => {
    let node = db.nodes.get(ti);
    if (node?.refIndex != null) node = db.nodes.get(node.refIndex) ?? node;
    if (!node) {
      const record = records.get(ti);
      return record?.name ? { kind: "base", name: record.name } : { kind: "base", name: `t${ti}` };
    }
    if (AGGREGATES.has(node.kind)) {
      return node.name
        ? { kind: "ref", name: node.name, base: node.kind, fields: [] }
        : { kind: node.kind, name: null, fields: [] };
    }
    if (node.kind === "pointer") {
      return { kind: "pointer", name: null, targetType: node.targetTypeIndex == null ? { kind: "base", name: "void" } : resolve(node.targetTypeIndex) };
    }
    if (node.kind === "array") {
      return { kind: "array", name: null, element: resolve(node.elementIndex ?? ti), count: node.dimensions?.[0] ?? null };
    }
    return { kind: "base", name: node.name ?? `t${ti}` };
  };
  return resolve;
}

function fieldToTypeLike(f: FlatField, resolve: Resolve): FieldTypeLike {
  return {
    // anonymous inline rows are matched by position on both sides
    name: f.name.startsWith("__unnamed@") ? null : f.name,
    offset: f.offset,
    bitfieldWidth: f.bitfieldWidth,
    bitfieldPosition: f.bitfieldPosition,
    type: resolve(f.id),
  };
}

/** The local type as the differ sees it. */
export function toTypeLike(local: FlatType, resolve: Resolve): TypeLike {
  const base: TypeLike = { kind: local.kind, name: local.name, sizeof: local.sizeof };
  if (local.kind === "enum") {
    return { ...base, constants: local.constants ?? [] };
  }
  return { ...base, fields: local.data.map((f) => fieldToTypeLike(f, resolve)) };
}

/**
 * Changes from the local build's type (`from`) to the corpus type (`to`).
 * An empty array means the two agree.
 */
export function diffLocal(local: FlatType, corpus: TypeLike, resolve: Resolve): Change[] {
  return diff(toTypeLike(local, resolve), corpus);
}
