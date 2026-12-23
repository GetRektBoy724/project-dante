import { diff, ChangeKind, type Change, type TypeLike } from "./TypeDiffer.js";

/**
 * Dump-based diff adapter — turns a published DumpDocument into the
 * TypeLike trees TypeDiffer consumes, WITHOUT the record envelope. This is
 * what the site and the worker run; the dump's typeTable is the resolution
 * table.
 *
 * THE G-DIFF RULE (docs/gdiff-spike.md): resolve members through the table,
 * never compare raw TPI indices — modifier records and forward-decls are
 * chased to their targets first. A shifted index is stream drift, not a
 * semantic change.
 */

export interface DumpMember {
  name: string;
  id: number;
  offset: number;
  ordinal: number;
  bitfieldWidth?: number;
  /** LF_BITFIELD position — the member's bit offset within its storage
   *  unit (undefined on pre-position dumps and non-bitfield members). */
  bitfieldPosition?: number;
  storageOffset?: number;
  /**
   * Members of an anonymous struct/union declared inline at this member.
   * Compiler-generated anonymous aggregates are not published types, so
   * without this their members could not be addressed at all
   * ("_ACCESS_STATE.Privileges.InitialPrivilegeSet" would dead-end).
   */
  nested?: {
    kind: "struct" | "union";
    sizeof: number;
    data: DumpMember[];
  };
}

export interface DumpType {
  name: string;
  id: number;
  kind: "struct" | "union" | "enum" | "base" | "pointer" | "array";
  sizeof: number;
  data: DumpMember[];
}

export interface DumpTypeTableRow {
  k: string;
  n?: string;
  s?: number;
  u?: number;
  d?: number[];
  /** LF_BITFIELD position for bitfield records (raw envelope path). */
  bp?: number;
}

export interface DumpLike {
  types: DumpType[];
  typeTable: Record<string, DumpTypeTableRow>;
}

const MAX_DEPTH = 24;

export class DumpAdapter {
  private readonly table: Map<number, DumpTypeTableRow>;
  private readonly byName: Map<string, DumpType>;
  /** Anon rows cached per (parent, memberTypeIndex) to keep trees finite. */
  private readonly anonCache = new Map<string, TypeLike>();

  constructor(private readonly dump: DumpLike) {
    this.table = new Map(
      Object.entries(dump.typeTable).map(([ti, row]) => [Number(ti), row] as const),
    );
    this.byName = new Map(dump.types.map((t) => [t.name, t] as const));
  }

  /** The named aggregate as a top-level TypeLike (inline fields, refs at members). */
  typeByName(name: string): TypeLike | null {
    const t = this.byName.get(name);
    if (!t) return null;
    return this.aggregate(t, 0);
  }

  private aggregate(t: DumpType, depth: number): TypeLike {
    return {
      kind: t.kind === "enum" ? "enum" : t.kind,
      name: t.name,
      sizeof: t.sizeof,
      fields: t.data.map((f) => ({
        name: f.name.startsWith("__unnamed@") ? null : f.name,
        offset: f.offset,
        bitfieldWidth: f.bitfieldWidth,
        bitfieldPosition: f.bitfieldPosition,
        type: this.resolve(f.id, depth + 1),
      })),
    };
  }

  /**
   * Resolves a member's type index to a TypeLike. Chases modifiers and
   * forward-decls FIRST (the G-DIFF rule); named aggregates become REFs
   * (the structural cycle cut); anonymous aggregates inline.
   */
  private resolve(ti: number, depth: number): TypeLike {
    if (depth > MAX_DEPTH) return { kind: "base", name: "…" };

    // chase wrappers: modifier -> underlying; forward-decl -> its definition
    let row = this.table.get(ti);
    let hops = 0;
    while (row && hops < 8) {
      if (row.k === "modifier" && row.u != null) {
        ti = row.u;
        row = this.table.get(ti);
        hops++;
        continue;
      }
      if ((row.k === "struct" || row.k === "union" || row.k === "enum") && row.n) {
        const def = this.byName.get(row.n);
        if (def) {
          // forward-decl (or the def itself): canonical = the named def, as REF
          return { kind: "ref", name: row.n, base: row.k, fields: [] };
        }
        // named but never defined in the dump's types: opaque
        return { kind: "ref", name: row.n, base: row.k, fields: [] };
      }
      break;
    }
    if (!row) return { kind: "base", name: `t${ti}` };

    switch (row.k) {
      case "struct":
      case "union": {
        if (row.n) {
          return { kind: "ref", name: row.n, base: row.k, fields: [] };
        }
        // anonymous aggregate: the dump's types[] only carries NAMED
        // aggregates, so anonymous members resolved here have no inline
        // data in the dump — flatten already inlined their rows into the
        // parent's data with __unnamed@ names; treat the anon reference as
        // a marker node (diffing happens over the parent's rows)
        return { kind: row.k, name: null, fields: [] };
      }
      case "enum":
        return { kind: "enum", name: row.n ?? null, fields: [], constants: [] };
      case "pointer": {
        const target = row.u != null ? this.table.get(row.u) : undefined;
        if (target && (target.k === "struct" || target.k === "union") && target.n) {
          return {
            kind: "pointer",
            name: null,
            targetType: { kind: "ref", name: target.n, base: target.k, fields: [] },
          };
        }
        if (target && (target.k === "struct" || target.k === "union")) {
          return { kind: "pointer", name: null, targetType: { kind: target.k, name: null, fields: [] } };
        }
        return {
          kind: "pointer",
          name: null,
          targetType: row.u != null ? this.resolve(row.u, depth + 1) : { kind: "base", name: "void" },
        };
      }
      case "array":
        return {
          kind: "array",
          name: null,
          element: row.u != null ? this.resolve(row.u, depth + 1) : { kind: "base", name: "?" },
          count: row.d && row.d.length > 0 ? row.d[0]! : null,
        };
      default:
        return { kind: "base", name: row.n ?? `t${ti}` };
    }
  }

  /** Convenience: diff one named type between two dumps. */
  static diffType(a: DumpLike, b: DumpLike, name: string): Change[] {
    const ta = new DumpAdapter(a).typeByName(name);
    const tb = new DumpAdapter(b).typeByName(name);
    if (!ta || !tb) {
      return [
        {
          path: name,
          kind: ChangeKind.TYPE_CHANGED,
          detail: `whole type ${!ta ? "added" : "removed"} (present in ${!ta ? "newer" : "older"} build only)`,
        },
      ];
    }
    return diff(ta, tb);
  }
}
