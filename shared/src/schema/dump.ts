import { z } from "zod";

/**
 * The dump-format contract — the seam. Everything that persists flows through
 * these schemas; the v2 in-browser JS parser will be gated by the same
 * goldens and must emit this same shape.
 */

export const FORMAT_VERSION = 1;

/**
 * Renderer semantics version, mixed into buildHash: cSource is not part of
 * the canonical hash payload (it is derived), so without this a renderer
 * change would leave stale rendered text published under an unchanged
 * buildHash and the store would skip republishing. Bump on every renderer
 * semantics change (primitives, bitfield grouping, …).
 *
 * 3: members of anonymous aggregates are carried as `nested`, so paths
 *    through them resolve instead of dead-ending.
 *
 * 4: C++ compiland PDB support — forward-decl records no longer
 *    materialize (undefined fwd decls stop publishing as empty stub
 *    types), scoped anonymous names inline, and the renderer follows
 *    fwd→def lookups.
 *
 * 5: bitfield placement — member rows gain `bitfieldPosition` (the
 *    LF_BITFIELD position), the timeline index records bitfield
 *    placement per state, and BITFIELD_CHANGED fires on position
 *    shifts, not just width changes.
 */
export const RENDERER_VERSION = 5;

export const Kind = z.enum([
  "struct",
  "union",
  "enum",
  "base",
  "pointer",
  "array",
  "function",
  "modifier",
  "ref",
  "unknown",
]);
export type Kind = z.infer<typeof Kind>;

/**
 * Field row. Inherit the Vergilius YAML shape (name/id/offset/ordinal) plus
 * the identity fields the original never recorded: explicit bitfield width
 * and storage offset (no more "Name:40" smuggling).
 */
export const Field = z.object({
  name: z.string(),
  /** Raw PDB type index of the field's declared type. */
  id: z.number().int().nonnegative(),
  /** Byte offset from the start of the containing type. */
  offset: z.number().int().nonnegative(),
  /** Declaration order within the containing type. */
  ordinal: z.number().int().nonnegative(),
  /** Bitfield width in bits, when this field is a bitfield. */
  bitfieldWidth: z.number().int().positive().optional(),
  /** Byte offset of the bitfield storage unit, when a bitfield. */
  storageOffset: z.number().int().nonnegative().optional(),
});
export type Field = z.infer<typeof Field>;

export const Symbol = z.object({
  name: z.string().min(1),
  /** Relative virtual address, hex without 0x prefix is NOT allowed — plain number. */
  rva: z.number().int().nonnegative(),
  /** PE section name, e.g. ".text". */
  section: z.string().min(1),
});
export type Symbol = z.infer<typeof Symbol>;

export const Type = z.object({
  /** Position-qualified name for anonymous types: `__unnamed@<parent>+<ordinal>`. */
  name: z.string(),
  /** Raw PDB type index (provenance). */
  id: z.number().int().nonnegative(),
  kind: Kind,
  sizeof: z.number().int().nonnegative(),
  isConst: z.boolean().optional(),
  isVolatile: z.boolean().optional(),
  data: z.array(Field).default([]),
});
export type Type = z.infer<typeof Type>;

export const Dump = z.object({
  /** Breaking format major; consumers MUST reject format > supported. */
  format: z.literal(FORMAT_VERSION),
  /** Additive revision; consumers ignore unknown additive fields. */
  revision: z.number().int().nonnegative(),
  family: z.string(),
  osname: z.string(),
  buildnumber: z.string(),
  arch: z.enum(["x86", "x64", "arm64"]),
  timestamp: z.number().int().nonnegative(),
  /** PDB GUID (with dashes) — provenance the original Vergilius never recorded. */
  pdbGuid: z.string().uuid(),
  /** PDB age. */
  pdbAge: z.number().int().nonnegative(),
  /** Content hash over the canonical type+symbol set; equal hash = skip republish. */
  buildHash: z.string().length(64),
  types: z.array(Type),
  symbols: z.array(Symbol).default([]),
});
export type Dump = z.infer<typeof Dump>;
