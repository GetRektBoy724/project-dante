import { z } from "zod";

/**
 * The record JSON emitted by the Rust thin CLI (dante-pdb). The CLI decodes;
 * TypeScript owns semantics — vergilize consumes exactly this shape.
 */

export const RecordKind = z.enum([
  "struct",
  "union",
  "enum",
  "class",
  "member",
  "enumerate",
  "fieldlist",
  "bitfield",
  "pointer",
  "array",
  "procedure",
  "arglist",
  "modifier",
  "base",
  "nested",
  "methodlist",
  // parsed but unmodeled C++ machinery (the discriminant is the kind);
  // "unknown" stays reserved for parse failures
  "member_function",
  "overloaded_method",
  "method",
  "static_member",
  "base_class",
  "virtual_base_class",
  "vftable_ptr",
  "unhandled",
  "unknown",
]);
export type RecordKind = z.infer<typeof RecordKind>;

/**
 * Opaque record for leaves the pdb crate does not decode. NEVER dropped —
 * a spike in the unknown-leaf counter is the standing alarm that the crate
 * is stale; the data is preserved for later decoding.
 */
export const UnknownRecord = z.object({
  kind: z.literal("unknown"),
  leafId: z.number().int().nonnegative(),
  raw: z.string(),
});
export type UnknownRecord = z.infer<typeof UnknownRecord>;

export const Record = z.object({
  /** Sequential type index within the TPI stream. */
  typeIndex: z.number().int().nonnegative(),
  kind: RecordKind,
  name: z.string().nullable().optional(),
  /** Forward declaration marker (struct/class/union appear twice: fwd + def). */
  forwardDecl: z.boolean().optional(),
  sizeof: z.number().int().nonnegative().optional(),
  /** Payload depends on kind; vergilize interprets per kind. */
  data: z.array(z.unknown()).default([]),
  /** Pointer/array/modifier/procedure target type index. */
  underlying_type: z.number().int().nonnegative().nullable().optional(),
  /** Aggregate: the fieldlist record's index. */
  fields: z.number().int().nonnegative().nullable().optional(),
  isConst: z.boolean().optional(),
  isVolatile: z.boolean().optional(),
  /** Present when the record is one of the known-opaque kinds. */
  unknown: UnknownRecord.optional(),
});
export type Record = z.infer<typeof Record>;

export const PublicSymbol = z.object({
  name: z.string().min(1),
  rva: z.number().int().nonnegative(),
  section: z.string().min(1),
  // zod strips unknown keys, so a schema without this field would silently
  // turn every public into "data" downstream (storage falls back to false)
  isFunction: z.boolean().default(false),
});
export type PublicSymbol = z.infer<typeof PublicSymbol>;

export const PdbEnvelope = z.object({
  schemaVersion: z.literal(1),
  pdbGuid: z.string().uuid(),
  pdbAge: z.number().int().nonnegative(),
  /** TPI header-declared record count, for the record-count band invariant. */
  declaredTypeCount: z.number().int().nonnegative(),
  records: z.array(Record),
  publics: z.array(PublicSymbol),
});
export type PdbEnvelope = z.infer<typeof PdbEnvelope>;
