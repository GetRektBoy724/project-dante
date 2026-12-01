import { describe, it, expect } from "vitest";
import {
  isPrimitiveIndex,
  isPrimitivePointer,
  primitiveScalarName,
  primitiveName,
  primitiveSize,
  primitiveRecord,
  RENDER_ARTIFACTS,
} from "../src/primitives.js";

/**
 * CodeView primitive indexes (cvinfo.h): bits 0-7 kind, bits 8-11
 * indirection. These are the values that were silently unresolvable before
 * the table existed — real ntoskrnl members reference them directly
 * (Flags2 is T_ULONG 0x22, UniqueProcessId is T_64PVOID 0x603).
 */
describe("primitives: CodeView index decoding", () => {
  it("treats only 1..0xFFF as primitives", () => {
    expect(isPrimitiveIndex(0x22)).toBe(true);
    expect(isPrimitiveIndex(0x603)).toBe(true);
    expect(isPrimitiveIndex(0xfff)).toBe(true);
    expect(isPrimitiveIndex(0)).toBe(false);
    expect(isPrimitiveIndex(0x1000)).toBe(false); // first TPI stream record
    expect(isPrimitiveIndex(6376)).toBe(false);
  });

  it("decodes the indirection bits above 0x0ff", () => {
    expect(isPrimitivePointer(0x603)).toBe(true); // near64 void
    expect(isPrimitivePointer(0x22)).toBe(false); // plain ULONG
    expect(isPrimitivePointer(0x610)).toBe(true); // near64 char
    expect(isPrimitivePointer(0x410)).toBe(true); // near32 char
  });

  it("names scalars the way Vergilius does", () => {
    expect(primitiveScalarName(0x03)).toBe("VOID");
    expect(primitiveScalarName(0x22)).toBe("ULONG");
    expect(primitiveScalarName(0x23)).toBe("ULONGLONG");
    expect(primitiveScalarName(0x12)).toBe("LONG");
    expect(primitiveScalarName(0x71)).toBe("WCHAR");
    expect(primitiveScalarName(0x603)).toBe("VOID"); // indirection stripped
    expect(primitiveScalarName(0x9999)).toBeNull();
  });

  it("appends '*' for pointer primitives", () => {
    expect(primitiveName(0x603)).toBe("VOID*");
    expect(primitiveName(0x610)).toBe("CHAR*");
    expect(primitiveName(0x22)).toBe("ULONG");
    expect(primitiveName(0x1000)).toBeNull();
  });

  it("reports x64 sizes (any indirection is 8 bytes)", () => {
    expect(primitiveSize(0x03)).toBe(0); // void
    expect(primitiveSize(0x10)).toBe(1); // CHAR
    expect(primitiveSize(0x22)).toBe(4); // ULONG
    expect(primitiveSize(0x23)).toBe(8); // ULONGLONG
    expect(primitiveSize(0x603)).toBe(8); // VOID*
    expect(primitiveSize(0x610)).toBe(8); // CHAR*
  });

  it("synthesizes renderer records (base for scalars, pointer for the rest)", () => {
    expect(primitiveRecord(0x22)).toEqual({ kind: "base", name: "ULONG", sizeof: 4 });
    // pointer record targets the scalar's base index, so the renderer
    // resolves "VOID*" through its normal pointer path
    expect(primitiveRecord(0x603)).toEqual({ kind: "pointer", underlying_type: 0x03 });
    expect(primitiveRecord(0x610)).toEqual({ kind: "pointer", underlying_type: 0x10 });
    expect(primitiveRecord(0x1000)).toBeNull();
  });

  it("leaves genuinely unknown primitive kinds unresolvable", () => {
    // kind 0x99 is not in the cvinfo table — better to stay unresolved
    // than to invent a type name
    expect(primitiveRecord(0x99)).toBeNull();
    expect(primitiveName(0x99)).toBeNull();
  });

  it("declares the artifact markers the ingest alarm and G6 share", () => {
    expect(RENDER_ARTIFACTS).toContain("unresolved");
    expect(RENDER_ARTIFACTS).toContain("%FIELD%");
    expect(RENDER_ARTIFACTS).toContain("/* bitfield */");
    expect(RENDER_ARTIFACTS).toContain("<unnamed-tag>");
  });
});
