import type { PdbEnvelope, Record } from "@dante/shared";
import { vergilize } from "../vergilize/vergilize.js";
import { flattenAll, type FlatType } from "../flatten/flatten.js";

/**
 * Full-dump self-consistency invariants (the standing G4 checks):
 *  1. every member's typeIndex resolves (to a record, a primitive, or an
 *     opaque fwd-ref) — no dangling references
 *  2. field extent ≤ sizeof for every aggregate (offset + sizeof(type) ≤
 *     sizeof(aggregate), where the field type's size is known)
 *  3. ordinal continuity within each fieldlist
 *  4. no unexplained unknown records (unknown records allowed only with a
 *     documented leafId in the allowlist)
 *  5. union member offsets within sizeof
 */

export interface InvariantReport {
  totalRecords: number;
  aggregates: number;
  fieldlistMembers: number;
  publicSymbols: number;
  violations: {
    danglingTypeRefs: { typeIndex: number; fieldOrdinal: number; memberTypeIndex: number }[];
    fieldExtentExceedsSizeof: { typeIndex: number; name: string | null; fieldOrdinal: number; extent: number; sizeof: number }[];
    ordinalGaps: { typeIndex: number; name: string | null; expected: number; actual: number }[];
    unexplainedUnknowns: { typeIndex: number; leafId?: number; variant?: string }[];
    unionOffsetsOutside: { typeIndex: number; name: string | null; offset: number; sizeof: number }[];
  };
}

export function checkInvariants(
  envelope: PdbEnvelope,
  explainedLeafIds: Set<number> = new Set(),
  // vergilize + flatten is the expensive part of an ingest and the caller
  // needs the same result to build the document; recomputing it here doubled
  // every build's cost.
  flatInput?: FlatType[],
): InvariantReport {
  const records = new Map<number, Record>(envelope.records.map((r) => [r.typeIndex, r]));
  const sizeOf = new Map<number, number>();
  for (const r of envelope.records) {
    if (r.sizeof != null) sizeOf.set(r.typeIndex, r.sizeof);
  }

  const report: InvariantReport = {
    totalRecords: envelope.records.length,
    aggregates: 0,
    fieldlistMembers: 0,
    publicSymbols: envelope.publics.length,
    violations: {
      danglingTypeRefs: [],
      fieldExtentExceedsSizeof: [],
      ordinalGaps: [],
      unexplainedUnknowns: [],
      unionOffsetsOutside: [],
    },
  };

  for (const r of envelope.records) {
    // Invariant 4: unknown records must be explained
    if (r.kind === "unknown") {
      const leafId = (r.data?.[0] as { leafId?: number } | undefined)?.leafId;
      const variant = (r.data?.[0] as { variant?: string } | undefined)?.variant;
      if (leafId == null || !explainedLeafIds.has(leafId)) {
        report.violations.unexplainedUnknowns.push({ typeIndex: r.typeIndex, leafId, variant });
      }
      continue;
    }

    if (["struct", "union", "enum"].includes(r.kind) && !r.forwardDecl) {
      report.aggregates++;
    }

    if (r.kind !== "fieldlist") continue;
    report.fieldlistMembers += r.data?.length ?? 0;

    // Invariant 3: ordinal continuity
    // The CLI numbers ordinals by ROW position (data.len() at emission),
    // counting every consumed row — including declarations (nested types,
    // methods) and markers (bitfields, unhandled) that carry no field
    // semantics. The expected counter must match that numbering: a row
    // skipped here without counting would manufacture a gap exactly where
    // the parser walked correctly (the win32k LF_NESTTYPE pattern).
    let expected = 0;
    for (const m of r.data ?? []) {
      if (typeof m !== "object" || m == null) continue;
      const row = m as { ordinal?: number; name?: string; typeIndex?: number; offset?: number; kind?: string };
      if (row.kind === "bitfield" || row.kind === "unhandled-member") {
        // no ordinal by construction; the row still occupies a slot
        expected++;
        continue;
      }
      if (row.ordinal !== expected) {
        report.violations.ordinalGaps.push({
          typeIndex: r.typeIndex,
          name: row.name ?? null,
          expected,
          actual: row.ordinal ?? -1,
        });
      }
      expected++;
    }
  }

  // Invariants 1, 2, 5 via the flattened dump shape
  const flat: FlatType[] = flatInput ?? flattenAll(vergilize(envelope), envelope);
  for (const t of flat) {
    const record = records.get(t.id);
    if (!record) continue;
    const isUnion = t.kind === "union";
    for (const f of t.data) {
      // Invariant 1: type reference resolves
      if (f.id >= 4096 && !records.has(f.id)) {
        report.violations.danglingTypeRefs.push({
          typeIndex: t.id,
          fieldOrdinal: f.ordinal,
          memberTypeIndex: f.id,
        });
      }
      // Invariant 2: extent ≤ sizeof (skip when member type size unknown)
      if (t.kind === "struct" && !isUnion) {
        const memberSize = sizeOf.get(f.id);
        if (memberSize != null && memberSize > 0) {
          const extent = f.offset + memberSize;
          if (extent > t.sizeof && !f.bitfieldWidth) {
            report.violations.fieldExtentExceedsSizeof.push({
              typeIndex: t.id,
              name: t.name,
              fieldOrdinal: f.ordinal,
              extent,
              sizeof: t.sizeof,
            });
          }
        }
      }
      // Invariant 5: union offsets within sizeof
      if (t.kind === "union" && f.offset >= t.sizeof && t.sizeof > 0) {
        report.violations.unionOffsetsOutside.push({
          typeIndex: t.id,
          name: t.name,
          offset: f.offset,
          sizeof: t.sizeof,
        });
      }
    }
  }

  return report;
}

export function reportIsClean(report: InvariantReport): boolean {
  const v = report.violations;
  return (
    v.danglingTypeRefs.length === 0 &&
    v.fieldExtentExceedsSizeof.length === 0 &&
    v.ordinalGaps.length === 0 &&
    v.unexplainedUnknowns.length === 0 &&
    v.unionOffsetsOutside.length === 0
  );
}
