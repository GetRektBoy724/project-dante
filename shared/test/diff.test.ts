import { describe, it, expect } from "vitest";
import { diff, ChangeKind } from "../src/diff/TypeDiffer.js";
import { timeline } from "../src/diff/TimelineDiffer.js";
import { diffSymbols, symbolHistories } from "../src/diff/SymbolDiffer.js";
import type { FieldTypeLike, TypeLike } from "../src/diff/TypeDiffer.js";

const base = (name: string): TypeLike => ({ kind: "base", name, fields: [] });
const struct = (name: string, size: number, fields: FieldTypeLike[]): TypeLike => ({
  kind: "struct", name, sizeof: size, fields,
});
const field = (name: string, offset: number, type: TypeLike = base("ULONG")): FieldTypeLike => ({
  name, offset, type,
});

describe("TypeDiffer (Java transcription port)", () => {
  it("identical structs produce no changes", () => {
    const a = struct("S", 16, [field("A", 0), field("B", 8)]);
    const b = struct("S", 16, [field("A", 0), field("B", 8)]);
    expect(diff(a, b)).toEqual([]);
  });

  it("moved field reports offset delta", () => {
    const a = struct("S", 16, [field("A", 0), field("B", 4)]);
    const b = struct("S", 24, [field("A", 0), field("B", 8)]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.kind).toBe(ChangeKind.MOVED);
    expect(changes[0]!.offsetDelta).toBe(4);
  });

  it("added and removed fields are listed", () => {
    const a = struct("S", 8, [field("A", 0), field("Old", 4)]);
    const b = struct("S", 8, [field("A", 0), field("New", 4)]);
    const kinds = diff(a, b).map((c) => c.kind).sort();
    expect(kinds).toEqual([ChangeKind.ADDED, ChangeKind.REMOVED]);
  });

  it("type change detected on same name different type", () => {
    const a = struct("S", 8, [field("A", 0, base("ULONG"))]);
    const b = struct("S", 8, [field("A", 0, { kind: "ref", name: "LIST_ENTRY", base: "struct", fields: [] })]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.kind).toBe(ChangeKind.TYPE_CHANGED);
    expect(changes[0]!.toType).toContain("LIST_ENTRY");
  });

  it("bitfield width change detected", () => {
    const a = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 3, type: base("ULONG") }]);
    const b = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 7, type: base("ULONG") }]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.kind).toBe(ChangeKind.BITFIELD_CHANGED);
  });

  it("bitfield POSITION shift alone is a change, detailed as bits ranges", () => {
    const a = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 3, bitfieldPosition: 5, type: base("ULONG") }]);
    const b = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 3, bitfieldPosition: 0, type: base("ULONG") }]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.kind).toBe(ChangeKind.BITFIELD_CHANGED);
    expect(changes[0]!.fromType).toBe("bits 5-7");
    expect(changes[0]!.toType).toBe("bits 0-2");
  });

  it("position undefined on one side never reads as a position change (pre-position data)", () => {
    // old dumps carry width only; 0 is REAL data for a first-member bitfield
    const a = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 3, type: base("ULONG") }]);
    const b = struct("S", 4, [{ name: "Flags", offset: 0, bitfieldWidth: 3, bitfieldPosition: 0, type: base("ULONG") }]);
    expect(diff(a, b)).toEqual([]);
  });

  it("inline anonymous aggregate is recursed", () => {
    const innerA: TypeLike = { kind: "union", name: null, fields: [field("Lo", 0), field("Hi", 4)] };
    const innerB: TypeLike = { kind: "union", name: null, fields: [field("Lo", 0), field("Hi", 8)] };
    const a = struct("S", 8, [field("Value", 0, innerA)]);
    const b = struct("S", 16, [field("Value", 0, innerB)]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.path).toBe("Value.Hi");
  });

  it("enum constant changes detected", () => {
    const a: TypeLike = { kind: "enum", name: "E", fields: [], constants: [
      { name: "A", value: 0 }, { name: "B", value: 1 }] };
    const b: TypeLike = { kind: "enum", name: "E", fields: [], constants: [
      { name: "A", value: 0 }, { name: "B", value: 5 }, { name: "C", value: 6 }] };
    const kinds = diff(a, b).map((c) => c.kind);
    expect(kinds).toContain(ChangeKind.VALUE_CHANGED);
    expect(kinds).toContain(ChangeKind.ADDED);
  });

  it("array count change detected", () => {
    const arrA: TypeLike = { kind: "array", name: null, fields: [], count: 16, element: base("ULONG") };
    const arrB: TypeLike = { kind: "array", name: null, fields: [], count: 32, element: base("ULONG") };
    const a = struct("S", 64, [field("Buf", 0, arrA)]);
    const b = struct("S", 128, [field("Buf", 0, arrB)]);
    const changes = diff(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.detail).toContain("array count 16 -> 32");
  });

  it("missing side reports whole type change", () => {
    const b = struct("S", 8, [field("A", 0)]);
    const changes = diff(null, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.detail).toContain("added");
  });
});

describe("TimelineDiffer (Java transcription port)", () => {
  const v1 = () => struct("S", 8, [field("A", 0), field("B", 4)]);
  const v2 = () => struct("S", 12, [field("A", 0), field("NEW", 4), field("B", 8)]);
  const v3 = () => struct("S", 12, [field("A", 0), field("NEW", 4), field("B", 8), field("Flags", 12)]);

  it("collapses stable runs and tracks add/remove", () => {
    const t = timeline([
      { label: "1507", tree: v1(), present: true },
      { label: "1607", tree: v2(), present: true },
      { label: "1703", tree: v2(), present: true },
      { label: "21h2", tree: v3(), present: true },
    ]);
    const b = t.fieldHistories.find((h) => h.path === "B")!;
    expect(b.points).toHaveLength(2);
    expect(b.points[0]).toEqual({ build: "1507", offset: 4 });
    expect(b.points[1]).toEqual({ build: "1607", offset: 8 });

    const added = t.fieldHistories.find((h) => h.path === "NEW")!;
    expect(added.addedIn).toBe("1607");
    expect(added.removedIn).toBeNull();

    const flags = t.fieldHistories.find((h) => h.path === "Flags")!;
    expect(flags.addedIn).toBe("21h2");
  });

  it("omits no-change transitions", () => {
    const t = timeline([
      { label: "b1", tree: v1(), present: true },
      { label: "b2", tree: v1(), present: true },
      { label: "b3", tree: v2(), present: true },
    ]);
    expect(t.transitions).toHaveLength(1);
    expect(t.transitions[0]!.from).toBe("b2");
  });

  it("absent builds produce transitions without crashing", () => {
    const t = timeline([
      { label: "1507", tree: v1(), present: true },
      { label: "1607", tree: null, present: false },
      { label: "1703", tree: v1(), present: true },
    ]);
    expect(t.transitions.length).toBeGreaterThan(0);
    expect(t.transitions[0]!.changes[0]!.detail).toContain("removed");
  });
});

describe("SymbolDiffer (presence semantics only)", () => {
  it("reports added/removed, never RVA movement", () => {
    const from = [
      { name: "KiInit", rva: 0x100, section: 8 },
      { name: "MmPaged", rva: 0x200, section: 25 },
      { name: "Gone", rva: 0x300, section: 25 },
    ];
    const to = [
      { name: "KiInit", rva: 0x999, section: 8 }, // moved — NOT a change
      { name: "MmPaged", rva: 0x200, section: 25 },
      { name: "New", rva: 0x400, section: 25 },
    ];
    const changes = diffSymbols(from, to);
    expect(changes).toEqual([
      { name: "Gone", kind: "REMOVED" },
      { name: "New", kind: "ADDED", rva: 0x400 },
    ]);
  });

  it("histories across builds track presence intervals", () => {
    const h = symbolHistories([
      { label: "b1", symbols: [{ name: "A", rva: 1, section: 1 }] },
      { label: "b2", symbols: [{ name: "A", rva: 2, section: 1 }, { name: "B", rva: 1, section: 1 }] },
      { label: "b3", symbols: [{ name: "B", rva: 3, section: 1 }] },
    ]);
    const a = h.find((x) => x.name === "A")!;
    expect(a.firstSeen).toBe("b1");
    expect(a.removedIn).toBe("b3");
    const b = h.find((x) => x.name === "B")!;
    expect(b.firstSeen).toBe("b2");
    expect(b.removedIn).toBeNull();
  });
});

describe("diffSymbols: a whitelist must honour includeRva", () => {
  const from = [
    { name: "KiServiceTable", rva: 0x1000, section: ".data" },
    { name: "PspNotifyEnableMask", rva: 0x2000, section: ".data" },
    { name: "Gone", rva: 0x3000, section: ".data" },
  ];
  const to = [
    { name: "KiServiceTable", rva: 0x1800, section: ".data" },
    { name: "PspNotifyEnableMask", rva: 0x2000, section: ".data" },
    { name: "Fresh", rva: 0x4000, section: ".data" },
  ];
  const only = ["KiServiceTable", "PspNotifyEnableMask", "Gone", "Fresh", "Typo"];
  const kinds = (opts: { includeRva?: boolean }) =>
    diffSymbols(from, to, { only, ...opts }).map((c) => [c.name, c.kind] as const);

  it("presence only: no MOVED rows, and no RVAs invented for them", () => {
    const out = diffSymbols(from, to, { only });
    const moved = out.filter((c) => c.kind === "MOVED");
    expect(moved).toHaveLength(0);
    const table = new Map(kinds({}).map(([n, k]) => [n, k]));
    expect(table.get("KiServiceTable")).toBe("UNCHANGED");
    expect(table.get("PspNotifyEnableMask")).toBe("UNCHANGED");
    expect(table.get("Gone")).toBe("REMOVED");
    expect(table.get("Fresh")).toBe("ADDED");
    expect(table.get("Typo")).toBe("NOT_FOUND");
  });

  it("presence only: a symbol present in both carries no before/after offsets", () => {
    const row = diffSymbols(from, to, { only: ["KiServiceTable"] })[0]!;
    expect(row.fromRva).toBeUndefined();
    expect(row.toRva).toBeUndefined();
    expect(row.rvaDelta).toBeUndefined();
  });

  it("includeRva: movement is reported with its delta", () => {
    const table = new Map(kinds({ includeRva: true }).map(([n, k]) => [n, k]));
    expect(table.get("KiServiceTable")).toBe("MOVED");
    expect(table.get("PspNotifyEnableMask")).toBe("UNCHANGED");
    const moved = diffSymbols(from, to, { only: ["KiServiceTable"], includeRva: true })[0]!;
    expect(moved.fromRva).toBe(0x1000);
    expect(moved.toRva).toBe(0x1800);
    expect(moved.rvaDelta).toBe(0x800);
  });

  it("every whitelisted name still gets a row", () => {
    expect(diffSymbols(from, to, { only })).toHaveLength(only.length);
    expect(diffSymbols(from, to, { only, includeRva: true })).toHaveLength(only.length);
  });
});

describe("TypeDiffer: a pointer or array with no target on one side", () => {
  const pointer = (target: TypeLike | null): TypeLike => ({ kind: "pointer", name: null, targetType: target });
  const array = (element: TypeLike | null): TypeLike => ({ kind: "array", name: null, element, count: 4 });
  const withField = (type: TypeLike): TypeLike => struct("S", 8, [field("F", 0, type)]);

  it("does not throw when the pointer target is missing on one side", () => {
    const from = withField(pointer(base("VOID")));
    const to = withField(pointer(null));
    const changes = diff(from, to);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: ChangeKind.TYPE_CHANGED, path: "F." });
  });

  it("treats a missing target on both sides as equal", () => {
    expect(diff(withField(pointer(null)), withField(pointer(null)))).toEqual([]);
  });

  it("does not throw when the array element is missing on one side", () => {
    const from = withField(array(base("ULONG")));
    const to = withField(array(null));
    const changes = diff(from, to);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: ChangeKind.TYPE_CHANGED });
  });

  it("names a missing target in a whole-type change", () => {
    const changes = diff(null, pointer(null));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: ChangeKind.TYPE_CHANGED, toType: "void*" });
  });
});
