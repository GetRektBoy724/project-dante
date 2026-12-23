import type { PdbEnvelope, Record } from "@dante/shared";

/**
 * Vergilize: record JSON (from the Rust CLI) → the native type tree.
 * TypeScript owns ALL semantics; the Rust CLI only decodes.
 *
 * Forward-reference canonicalization: named aggregates appear twice in the
 * TPI — a forward declaration (forwardDecl=true, no fields) at index F and
 * the definition at index D > F. Members reference F; canonical resolution
 * is D. Never-defined forward refs stay opaque (truly incomplete types).
 */

export interface FieldRef {
  name: string | null;
  /** Raw type index of the member's declared type. */
  typeIndex: number;
  offset: number;
  ordinal: number;
  bitfieldWidth?: number;
  /** Bit offset of the member within its storage unit (LF_BITFIELD.position).
   *  Absent on non-bitfield members and on entries built before positions
   *  were tracked. */
  bitfieldPosition?: number;
  storageOffset?: number;
}

export interface TypeNode {
  kind: "struct" | "union" | "enum" | "base" | "pointer" | "array" | "modifier" | "ref";
  /** Position-qualified name for anonymous types: `__unnamed@<parent>+<ordinal>`. */
  name: string | null;
  sizeof: number;
  typeIndex?: number;
  isConst?: boolean;
  isVolatile?: boolean;
  /** REF nodes: the canonical definition's index. */
  refIndex?: number;
  /** Members (struct/union) or constants (enum). */
  fields: FieldRef[];
  /** Enum constants: name + value. */
  constants?: { name: string; value: number | bigint }[];
  /** Pointer/array target type index. */
  targetTypeIndex?: number;
  elementIndex?: number;
  /** Array dimensions (byte sizes per the crate's docs). */
  dimensions?: number[];
  /** Enum: the underlying primitive's type index. */
  underlyingTypeIndex?: number;
}

export interface VergilizedDb {
  /** Canonical index by type name (the fwd→def resolution result). */
  byName: Map<string, number>;
  /** typeIndex → TypeNode (REF nodes point at canonical definitions). */
  nodes: Map<number, TypeNode>;
  /** Forward declarations that never got a definition. */
  opaqueForwardRefs: Set<number>;
}

function isAggregate(kind: string): boolean {
  return kind === "struct" || kind === "union" || kind === "enum";
}

export function vergilize(envelope: PdbEnvelope): VergilizedDb {
  const records = new Map<number, Record>();
  for (const r of envelope.records) records.set(r.typeIndex, r);

  // Pass 1: build fwd→def map by name for aggregates.
  const fwdToDef = new Map<number, number>();
  const nameToDef = new Map<string, number>();
  const nameToFwd = new Map<string, number>();

  for (const r of envelope.records) {
    if (!isAggregate(r.kind) || !r.name) continue;
    if (r.forwardDecl) {
      nameToFwd.set(r.name, r.typeIndex);
    } else {
      // Definition wins; a later definition overwrites an earlier one
      // (CodeView can emit multiple defs across compilation units — the
      // last one in TPI order is the linker-chosen one).
      nameToDef.set(r.name, r.typeIndex);
    }
  }
  for (const [name, defTi] of nameToDef) {
    const fwdTi = nameToFwd.get(name);
    if (fwdTi !== undefined) fwdToDef.set(fwdTi, defTi);
  }

  const canonical = (ti: number): number => fwdToDef.get(ti) ?? ti;

  // Pass 2: materialize nodes.
  const nodes = new Map<number, TypeNode>();
  const opaqueForwardRefs = new Set<number>();

  for (const r of envelope.records) {
    switch (r.kind) {
      case "struct":
      case "union": {
        if (r.forwardDecl) {
          const def = fwdToDef.get(r.typeIndex);
          if (def === undefined) opaqueForwardRefs.add(r.typeIndex);
          // fwd decls themselves don't materialize; refs resolve via canonical()
          break;
        }
        const fieldlist = r.fields != null ? records.get(r.fields) : undefined;
        const fields = fieldlist?.data
          ? fieldlist.data
              .map((m) => toFieldRef(m, records))
              .filter((f): f is FieldRef => f !== null)
          : [];
        nodes.set(r.typeIndex, {
          kind: r.kind,
          name: r.name ?? null,
          sizeof: r.sizeof ?? 0,
          typeIndex: r.typeIndex,
          fields,
        });
        break;
      }
      case "enum": {
        if (r.forwardDecl) break; // same canonicalization as aggregates
        const fieldlist = r.fields != null ? records.get(r.fields) : undefined;
        const constants = (fieldlist?.data ?? [])
          .filter((m) => typeof m === "object" && m !== null && "name" in m && "value" in m)
          .map((m) => ({ name: String((m as any).name), value: toNumber((m as any).value) }));
        nodes.set(r.typeIndex, {
          kind: "enum",
          name: r.name ?? null,
          sizeof: 0, // resolved via underlying type at render time
          typeIndex: r.typeIndex,
          fields: [],
          constants,
          // the underlying primitive's index (enum constant rows carry it
          // in the Vergilius dump shape)
          underlyingTypeIndex: r.underlying_type ?? undefined,
        });
        break;
      }
      case "pointer": {
        nodes.set(r.typeIndex, {
          kind: "pointer",
          name: null,
          sizeof: 8, // x64; refined by the caller if needed
          typeIndex: r.typeIndex,
          targetTypeIndex: r.underlying_type ?? undefined,
          fields: [],
        });
        break;
      }
      case "modifier": {
        // LF_MODIFIER carries const/volatile; resolve through to the base
        const target = r.underlying_type != null ? records.get(canonical(r.underlying_type)) : undefined;
        const node: TypeNode = {
          kind: target?.kind === "pointer" ? "pointer" : "base",
          name: target?.name ?? null,
          sizeof: target?.sizeof ?? 0,
          typeIndex: r.typeIndex,
          fields: [],
        };
        // The crate does not expose modifier kinds (const/volatile) in 0.8's
        // ModifierType; modifiers resolve transparently to their targets for
        // now and the flag is carried on the field row instead.
        nodes.set(r.typeIndex, node);
        break;
      }
      case "array": {
        nodes.set(r.typeIndex, {
          kind: "array",
          name: null,
          sizeof: 0,
          typeIndex: r.typeIndex,
          elementIndex: r.underlying_type ?? undefined,
          dimensions: (r.data ?? []).map((d) => Number(d)),
          fields: [],
        });
        break;
      }
      case "bitfield": {
        // standalone bitfield TYPE (length, position): members resolve to it
        nodes.set(r.typeIndex, {
          kind: "base",
          name: null,
          sizeof: 0,
          typeIndex: r.typeIndex,
          fields: [],
        });
        break;
      }
      default:
        // base / procedure / arglist / fieldlist / unknown: stored raw;
        // vergilize consumers only traverse aggregates and their field types.
        break;
    }
  }

  // Pass 3: named REF table for consumers (index by name → canonical).
  const byName = new Map<string, number>();
  for (const [name, ti] of nameToDef) byName.set(name, ti);

  return { byName, nodes, opaqueForwardRefs };

  /**
   * A fieldlist row becomes a FieldRef, or null for rows that declare
   * rather than occupy: LF_NESTTYPE declares a scoped type for a following
   * member to reference (win32k PDBs carry the declaration; kernel PDBs
   * reference the member directly), and unhandled rows (methods, static
   * members, base classes) are markers for the invariant layer — none of
   * them are storage fields.
   */
  function toFieldRef(m: unknown, recs: Map<number, Record>): FieldRef | null {
    const row = m as {
      name?: string;
      typeIndex?: number;
      offset?: number;
      ordinal?: number;
      kind?: string;
      length?: number;
      position?: number;
    };
    if (row.kind === "nested" || row.kind === "unhandled-member") return null;
    // Two bitfield shapes arrive from the CLI: (a) nested rows carrying
    // kind="bitfield" with length/position inline (crate-stitched members
    // inside FieldList.fields), and (b) members whose typeIndex points at a
    // STANDALONE bitfield type record whose data is [length, position].
    if (row.kind === "bitfield") {
      const length = row.length ?? 0;
      return {
        name: null,
        typeIndex: row.typeIndex ?? 0,
        offset: 0,
        ordinal: 0,
        bitfieldWidth: Number(length),
        bitfieldPosition: row.position != null ? Number(row.position) : undefined,
      };
    }
    const target = row.typeIndex != null ? recs.get(row.typeIndex) : undefined;
    if (target?.kind === "bitfield") {
      return {
        name: row.name ?? null,
        typeIndex: target.underlying_type ?? 0,
        offset: Number(row.offset ?? 0),
        ordinal: Number(row.ordinal ?? 0),
        bitfieldWidth: Number(target.data?.[0] ?? 0),
        bitfieldPosition: target.data?.[1] != null ? Number(target.data?.[1]) : undefined,
      };
    }
    return {
      name: row.name ?? null,
      typeIndex: row.typeIndex ?? 0,
      offset: Number(row.offset ?? 0),
      ordinal: Number(row.ordinal ?? 0),
    };
  }
}

function toNumber(v: unknown): number | bigint {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return v;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : BigInt(String(v));
}

/** Resolves a field's declared type through canonicalization to a REF or node. */
export function resolveType(
  db: VergilizedDb,
  envelope: PdbEnvelope,
  typeIndex: number,
  // A caller resolving many types in a row (flatten walks every field) must
  // pass the map: rebuilding it per call is O(records) each time and turns
  // flatten into the pipeline's largest cost.
  recordsInput?: Map<number, Record>,
): TypeNode | null {
  // primitives (index < 0x1000) have no record; callers map them by kind table
  const records =
    recordsInput ?? new Map(envelope.records.map((r) => [r.typeIndex, r] as const));
  let ti = typeIndex;
  for (let depth = 0; depth < 8; depth++) {
    const node = db.nodes.get(ti);
    if (node) return node;
    const rec = records.get(ti);
    if (!rec) return null;
    if (rec.kind === "modifier" && rec.underlying_type != null) {
      ti = rec.underlying_type;
      continue;
    }
    // forward decl without materialized node: resolve via canonical
    if (rec.forwardDecl && rec.name) {
      const defTi = db.byName.get(rec.name);
      if (defTi !== undefined) {
        ti = defTi;
        continue;
      }
      return null; // opaque forward ref
    }
    // base/other: synthesize a thin node
    if (rec.kind === "base" || rec.kind === "member" || rec.kind === "enumerate") {
      return {
        kind: "base",
        name: rec.name ?? null,
        sizeof: 0,
        typeIndex: ti,
        fields: [],
      };
    }
    return null;
  }
  return null;
}
