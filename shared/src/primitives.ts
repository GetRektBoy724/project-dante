/**
 * CodeView primitive type indexes (TPI indexes < 0x1000).
 *
 * Primitives are not records in the TPI stream — they are encoded directly
 * in the type index. Layout (cvinfo.h):
 *   bits  0-7 : primitive kind
 *   bits  8-11: indirection mode (0x100 near16 … 0x600 near64, 0x700 near128)
 *
 * Rendering names follow the Vergilius convention: T_ULONG → "ULONG",
 * T_UQUAD → "ULONGLONG", T_PVOID (0x603) → "VOID*".
 */

/** True when a type index is a primitive (not a TPI stream record). */
export function isPrimitiveIndex(typeIndex: number): boolean {
  return typeIndex > 0 && typeIndex < 0x1000;
}

/** True when the primitive index carries a pointer indirection. */
export function isPrimitivePointer(typeIndex: number): boolean {
  return isPrimitiveIndex(typeIndex) && (typeIndex & 0xf00) !== 0;
}

const KIND_NAMES: Record<number, string> = {
  0x03: "VOID",
  0x08: "HRESULT",
  0x10: "CHAR",
  0x20: "UCHAR",
  0x70: "CHAR", // T_RCHAR — plain char
  0x71: "WCHAR",
  0x7a: "CHAR16",
  0x7b: "CHAR32",
  0x68: "CHAR", // T_INT1
  0x69: "UCHAR", // T_UINT1
  0x11: "SHORT",
  0x21: "USHORT",
  0x72: "SHORT", // T_INT2
  0x73: "USHORT", // T_UINT2
  0x12: "LONG",
  0x22: "ULONG",
  0x74: "LONG", // T_INT4
  0x75: "ULONG", // T_UINT4
  0x13: "LONGLONG",
  0x23: "ULONGLONG",
  0x76: "LONGLONG", // T_INT8
  0x77: "ULONGLONG", // T_UINT8
  0x14: "INT128", // T_OCTA
  0x24: "UINT128", // T_UOCTA
  0x78: "INT128",
  0x79: "UINT128",
  0x46: "FLOAT16", // T_REAL16
  0x40: "FLOAT", // T_REAL32
  0x45: "FLOAT32PP",
  0x44: "FLOAT48",
  0x41: "DOUBLE", // T_REAL64
  0x42: "FLOAT80",
  0x43: "FLOAT128",
  0x50: "COMPLEX32",
  0x51: "COMPLEX64",
  0x52: "COMPLEX80",
  0x53: "COMPLEX128",
  0x30: "BOOL8",
  0x31: "BOOL16",
  0x32: "BOOL", // T_BOOL32
  0x33: "BOOL64",
};

const KIND_SIZES: Record<number, number> = {
  0x03: 0, // void
  0x08: 4,
  0x10: 1, 0x20: 1, 0x70: 1, 0x71: 2, 0x7a: 2, 0x7b: 4,
  0x68: 1, 0x69: 1,
  0x11: 2, 0x21: 2, 0x72: 2, 0x73: 2,
  0x12: 4, 0x22: 4, 0x74: 4, 0x75: 4,
  0x13: 8, 0x23: 8, 0x76: 8, 0x77: 8,
  0x14: 16, 0x24: 16, 0x78: 16, 0x79: 16,
  0x46: 2, 0x40: 4, 0x45: 4, 0x44: 6, 0x41: 8, 0x42: 10, 0x43: 16,
  0x50: 8, 0x51: 16, 0x52: 20, 0x53: 32,
  0x30: 1, 0x31: 2, 0x32: 4, 0x33: 8,
};

/** Base kind bits of a primitive index (indirection stripped). */
function kindBits(typeIndex: number): number {
  return typeIndex & 0xff;
}

/** Display name for a primitive's underlying scalar ("ULONG", "VOID", …). */
export function primitiveScalarName(typeIndex: number): string | null {
  if (!isPrimitiveIndex(typeIndex)) return null;
  return KIND_NAMES[kindBits(typeIndex)] ?? null;
}

/**
 * Display name for a primitive type index, including pointer indirection
 * ("ULONG", "VOID*"). Null when unknown.
 */
export function primitiveName(typeIndex: number): string | null {
  const base = primitiveScalarName(typeIndex);
  if (base == null) return null;
  return isPrimitivePointer(typeIndex) ? `${base}*` : base;
}

/** Size in bytes of the primitive's scalar part (pointers: 8 on x64). */
export function primitiveSize(typeIndex: number): number {
  if (!isPrimitiveIndex(typeIndex)) return 0;
  if (isPrimitivePointer(typeIndex)) return 8;
  return KIND_SIZES[kindBits(typeIndex)] ?? 0;
}

/**
 * A synthetic renderer record for a primitive index: a base record for
 * scalars, a pointer record (targeting the scalar's base index) for
 * indirected primitives. Shape-compatible with the renderer's `base` and
 * `pointer` record kinds.
 */
export function primitiveRecord(
  typeIndex: number,
):
  | { kind: "base"; name: string; sizeof: number }
  | { kind: "pointer"; underlying_type: number }
  | null {
  if (!isPrimitiveIndex(typeIndex)) return null;
  const name = primitiveScalarName(typeIndex);
  if (name == null) return null;
  if (isPrimitivePointer(typeIndex)) {
    return { kind: "pointer", underlying_type: kindBits(typeIndex) };
  }
  return { kind: "base", name, sizeof: primitiveSize(typeIndex) };
}

/**
 * Markers that must never appear in rendered C. They mean the renderer lost
 * a real-PDB shape: an unresolved type index, an unsubstituted field
 * placeholder, or an unparsed bitfield.
 */
export const RENDER_ARTIFACTS = [
  "unresolved",
  "%FIELD%",
  "/* bitfield */",
  "/* modifier */",
  "<unnamed-tag>",
  "unionvolatile",
  "enumvolatile",
] as const;
