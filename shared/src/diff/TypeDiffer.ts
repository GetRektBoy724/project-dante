/**
 * TypeDiffer — transcription port of the Java reference
 * (java/src/main/java/com/vergiliusproject/api/diff/TypeDiffer.java, 9 tests).
 * Pure model-in/model-out; no I/O.
 */

export enum ChangeKind {
  ADDED = "ADDED",
  REMOVED = "REMOVED",
  MOVED = "MOVED",
  TYPE_CHANGED = "TYPE_CHANGED",
  BITFIELD_CHANGED = "BITFIELD_CHANGED",
  VALUE_CHANGED = "VALUE_CHANGED",
}

export interface Change {
  path: string;
  kind: ChangeKind;
  fromOffset?: number;
  toOffset?: number;
  offsetDelta?: number;
  fromType?: string;
  toType?: string;
  detail?: string;
}

export interface FieldTypeLike {
  name: string | null;
  offset: number;
  bitfieldWidth?: number;
  /** LF_BITFIELD position (undefined on pre-position data). */
  bitfieldPosition?: number;
  type: TypeLike;
}

export interface TypeLike {
  kind: string;
  name: string | null;
  sizeof?: number;
  fields?: FieldTypeLike[];
  constants?: { name: string; value: number | bigint }[];
  targetType?: TypeLike | null;
  element?: TypeLike | null;
  count?: number | null;
  base?: string;
}

function decl(node: TypeLike): string {
  switch (node.kind) {
    case "base":
      return node.base ?? node.name ?? node.kind;
    case "ref":
      return `${node.base ?? "struct"} ${node.name}`;
    case "pointer":
      return `${node.targetType ? decl(node.targetType) : "void"}*`;
    case "array":
      return decl(node.element ?? { kind: "base", name: "void" });
    default:
      return `${node.kind} ${node.name ?? ""}`.trim();
  }
}

export function diff(from: TypeLike | null, to: TypeLike | null, path = ""): Change[] {
  const out: Change[] = [];
  if (from == null && to == null) return out;
  if (from == null || to == null || from.kind !== to.kind) {
    out.push({
      path,
      kind: ChangeKind.TYPE_CHANGED,
      fromType: from ? decl(from) : undefined,
      toType: to ? decl(to) : undefined,
      detail: `whole type ${from == null ? "added" : "removed"}`,
    });
    return out;
  }
  walk(from, to, path, out);
  return out;
}

function walk(from: TypeLike, to: TypeLike, path: string, out: Change[]): void {
  switch (to.kind) {
    case "struct":
    case "union":
      diffFields(from.fields ?? [], to.fields ?? [], path, out);
      break;
    case "enum":
      diffConstants(from.constants ?? [], to.constants ?? [], path, out);
      break;
    case "pointer": {
      const fromTarget = from.targetType ?? null;
      const toTarget = to.targetType ?? null;
      if (fromTarget == null || toTarget == null) {
        if (fromTarget !== toTarget) {
          out.push({ path, kind: ChangeKind.TYPE_CHANGED, fromType: fromTarget ? decl(fromTarget) + "*" : undefined, toType: toTarget ? decl(toTarget) + "*" : undefined, detail: "pointer target added or removed" });
        }
        break;
      }
      walk(fromTarget, toTarget, path + "*", out);
      break;
    }
    case "array": {
      if (from.count != null && to.count != null && from.count !== to.count) {
        out.push({
          path,
          kind: ChangeKind.TYPE_CHANGED,
          fromType: `[${from.count}]`,
          toType: `[${to.count}]`,
          detail: `array count ${from.count} -> ${to.count}`,
        });
      }
      const fromElement = from.element ?? null;
      const toElement = to.element ?? null;
      if (fromElement == null || toElement == null) {
        if (fromElement !== toElement) {
          out.push({ path, kind: ChangeKind.TYPE_CHANGED, fromType: fromElement ? decl(fromElement) : undefined, toType: toElement ? decl(toElement) : undefined, detail: "array element added or removed" });
        }
        break;
      }
      walk(fromElement, toElement, path, out);
      break;
    }
    default: {
      const fd = decl(from);
      const td = decl(to);
      if (fd !== td) {
        out.push({ path, kind: ChangeKind.TYPE_CHANGED, fromType: fd, toType: td });
      }
    }
  }
}

function diffFields(from: FieldTypeLike[], to: FieldTypeLike[], path: string, out: Change[]): void {
  const toByName = new Map<string, FieldTypeLike>();
  let anonIdx = 0;
  for (const f of to) {
    if (f.name != null) toByName.set(f.name, f);
  }
  const toAnon = new Map<number, FieldTypeLike>();
  for (const f of to) {
    if (f.name == null) toAnon.set(anonIdx++, f);
  }

  let anonPos = 0;
  const fromNames = new Set<string>();
  for (const fromField of from) {
    if (fromField.name != null) fromNames.add(fromField.name);
    const fieldPath =
      path + (fromField.name != null ? fromField.name : `<anon#${anonPos}>`);
    anonPos++;

    const toField = fromField.name != null ? toByName.get(fromField.name) : toAnon.get(anonPos - 1);
    if (toField == null) {
      out.push({
        path: fieldPath,
        kind: ChangeKind.REMOVED,
        fromOffset: fromField.offset,
        fromType: decl(fromField.type),
      });
      continue;
    }
    compareMatched(fieldPath, fromField, toField, out);
  }

  for (const toField of to) {
    if (toField.name != null && !fromNames.has(toField.name)) {
      out.push({
        path: path + toField.name,
        kind: ChangeKind.ADDED,
        toOffset: toField.offset,
        toType: decl(toField.type),
      });
    }
  }
}

function compareMatched(
  fieldPath: string,
  fromField: FieldTypeLike,
  toField: FieldTypeLike,
  out: Change[],
): void {
  const delta = toField.offset - fromField.offset;
  if (delta !== 0) {
    out.push({
      path: fieldPath,
      kind: ChangeKind.MOVED,
      fromOffset: fromField.offset,
      toOffset: toField.offset,
      offsetDelta: delta,
    });
  }
  // a bitfield member changes when its WIDTH moves OR when it shifts to a
  // different bit position within the same storage unit — the offset is
  // the storage unit's byte offset, identical for every member in the
  // run, so a position-only change is invisible to the offset compare.
  const widthChanged = fromField.bitfieldWidth !== toField.bitfieldWidth;
  // comparable only when both sides carry positions: undefined (a build
  // predating the field) vs 0 (the first member of a bitfield run) must not
  // read as a change — the rederive transition would otherwise flood every
  // bitfield-leading struct with spurious BITFIELD_CHANGED entries
  const positionChanged =
    fromField.bitfieldPosition != null &&
    toField.bitfieldPosition != null &&
    fromField.bitfieldPosition !== toField.bitfieldPosition;
  if (widthChanged || positionChanged) {
    const bits = (w?: number, p?: number): string =>
      w == null
        ? "not a bitfield"
        : p != null
          ? `bits ${p}-${p + w - 1}`
          : `width ${w}`;
    out.push({
      path: fieldPath,
      kind: ChangeKind.BITFIELD_CHANGED,
      fromType: bits(fromField.bitfieldWidth, fromField.bitfieldPosition),
      toType: bits(toField.bitfieldWidth, toField.bitfieldPosition),
    });
  }

  const fromType = fromField.type;
  const toType = toField.type;

  // anonymous wrapper nodes (inline aggregates, arrays, pointers, enums)
  // are compared structurally, not by declaration
  const bothAnonymous =
    fromType.name == null &&
    toType.name == null &&
    fromType.kind === toType.kind &&
    ["struct", "union", "array", "pointer", "enum"].includes(fromType.kind);
  if (bothAnonymous) {
    walk(fromType, toType, fieldPath + ".", out);
    return;
  }

  const fd = decl(fromType);
  const td = decl(toType);
  if (fd !== td) {
    out.push({ path: fieldPath, kind: ChangeKind.TYPE_CHANGED, fromType: fd, toType: td });
  }
}

function diffConstants(
  from: { name: string; value: number | bigint }[],
  to: { name: string; value: number | bigint }[],
  path: string,
  out: Change[],
): void {
  const toValues = new Map(to.map((c) => [c.name, c.value]));
  const fromNames = new Set(from.map((c) => c.name));
  for (const c of from) {
    const toValue = toValues.get(c.name);
    if (toValue == null) {
      out.push({ path: path + c.name, kind: ChangeKind.REMOVED, fromType: `value ${c.value}` });
    } else if (toValue !== c.value) {
      out.push({
        path: path + c.name,
        kind: ChangeKind.VALUE_CHANGED,
        fromType: `value ${c.value}`,
        toType: `value ${toValue}`,
      });
    }
  }
  for (const c of to) {
    if (!fromNames.has(c.name)) {
      out.push({ path: path + c.name, kind: ChangeKind.ADDED, toType: `value ${c.value}` });
    }
  }
}
