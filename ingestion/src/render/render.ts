import type { Record as PdbRecord } from "@dante/shared";

/**
 * Renderer — port of FieldBuilder.java's emission rules (java/src/main/
 * java/com/vergiliusproject/FieldBuilder.java). The INFERENCE layer
 * (findDuplicates/getSizeOfUnion/getFirstPieceOfStruct/printUnionFields)
 * is deleted: records carry real nesting; the renderer only prints it.
 *
 * Quirks preserved from the reference (they are the product-visible
 * contract, captured in the flat-renderer goldens):
 *  - getModifier (FieldBuilder.java:227): const is never rendered;
 *    volatile renders as a "volatile " prefix.
 *  - retSpaces (:29): offset comments at column 75; long lines collapse
 *    to a single space before "//0x".
 *  - Top-level aggregates get the "//0xSIZE bytes (sizeof)" header;
 *    bodyless enums print name-only with a trailing space (toString quirk).
 *  - Trivial types render "TYPE " with a trailing space (toString quirk).
 *  - Pointer-to-named-aggregate: "struct NAME*" (REF);
 *    pointer-to-anonymous-aggregate: inline body then "*".
 *  - Function fields: "RET (Name)(TYPE arg1, TYPE arg2)" with fabricated
 *    arg names, and the retval carries a trailing space quirk.
 */

export interface RenderInput {
  records: Map<number, PdbRecord>;
}

const UNKNOWN_TI = -1;

interface NamedTypeRef {
  refKind: "struct" | "union" | "enum";
  name: string;
}

function isAggregateKind(kind: string): boolean {
  return kind === "struct" || kind === "union" || kind === "enum";
}

function modifierOf(rec: PdbRecord): string {
  if (rec.isVolatile) return "volatile ";
  return "";
}

export function renderType(records: Map<number, PdbRecord>, typeIndex: number): string {
  const out = renderNode(records, typeIndex, 0, 0, true);
  return out + " "; // toString quirk: trailing space at top level
}

function renderNode(
  records: Map<number, PdbRecord>,
  typeIndex: number,
  indent: number,
  baseOffset: number,
  isTopLevel: boolean,
): string {
  const rec = records.get(typeIndex);
  if (!rec) return `/* unresolved 0x${typeIndex.toString(16)} */`;

  switch (rec.kind) {
    case "base":
      return modifierOf(rec) + (rec.name ?? "void");

    case "pointer": {
      const targetTi = rec.underlying_type ?? UNKNOWN_TI;
      const target = records.get(targetTi);
      // Pointer to a NAMED aggregate: "struct NAME*" REF
      if (target && isAggregateKind(target.kind) && target.name) {
        return `${target.kind} ${target.name}*${modifierOf(rec).trim() ? " " + modifierOf(rec).trim() : ""}`;
      }
      // Pointer to anonymous aggregate: the multi-line inline shape
      // "struct\n{\n ... \n}* Name;" (FieldBuilder pointer-deref rule)
      if (target && isAggregateKind(target.kind)) {
        return `${target.kind}\n{\n`;
      }
      // Otherwise: render the target then append "*"
      const inner = renderNode(records, targetTi, indent, baseOffset, false);
      return inner + "*";
    }

    case "array": {
      // element type only; dimensions attach at the FIELD-NAME site
      // ("WCHAR Buffer[64]"), so the member line owns the suffix
      const elTi = rec.underlying_type ?? UNKNOWN_TI;
      return renderNode(records, elTi, indent, baseOffset, false);
    }

    case "procedure": {
      // return type + args; args have fabricated names; retval carries a
      // trailing space (the golden "VOID (Cb)(...)" shape)
      const retTi = rec.underlying_type ?? UNKNOWN_TI;
      const ret = renderNode(records, retTi, indent, baseOffset, false) + " ";
      const args = (rec.data ?? []).map(Number);
      const argList = args
        .map((ti, i) => `${renderNode(records, ti, indent, baseOffset, false)} arg${i + 1}`)
        .join(", ");
      return `${ret}(%FIELD%)(${argList})`;
    }

    case "struct":
    case "union":
    case "enum": {
      if (isTopLevel) {
        return renderTopLevelAggregate(records, typeIndex, indent, baseOffset);
      }
      // Nested named aggregate: REF
      if (rec.name) {
        return `${rec.kind} ${rec.name}`;
      }
      // Nested anonymous aggregate: keyword + inline body
      const body = renderAggregateBody(records, typeIndex, indent, baseOffset, false);
      return `${rec.kind}${body ? "\n" + body : ""}`;
    }

    default:
      return `/* ${rec.kind} */`;
  }
}

function renderTopLevelAggregate(
  records: Map<number, PdbRecord>,
  typeIndex: number,
  indent: number,
  baseOffset: number,
): string {
  const rec = records.get(typeIndex)!;
  const header = `//0x${(rec.sizeof ?? 0).toString(16)} bytes (sizeof)\n`;

  if (rec.kind === "enum") {
    // Bodyless enum: the size header is STILL emitted (FieldBuilder prints
    // it unconditionally at top level), then "enum NAME;"
    const fl = rec.fields != null ? records.get(rec.fields) : undefined;
    const constants = (fl?.data ?? []) as { name?: string; value?: string }[];
    if ((rec.sizeof ?? 0) === 0 || constants.length === 0) {
      return `${header}enum ${rec.name};`;
    }
    const lines = constants.map(
      (c, i) => `    ${c.name} = ${c.value}${i < constants.length - 1 ? "," : ""}`,
    );
    return `${header}enum ${rec.name}\n{\n${lines.join("\n")}\n};`;
  }

  const kw = rec.kind; // "struct" | "union"
  const body = renderAggregateBody(records, typeIndex, indent + 1, baseOffset, true);
  if (!body) {
    return `${kw} ${rec.name}`; // bodyless
  }
  return `${header}${kw} ${rec.name}\n{\n${body}\n};`;
}

function renderAggregateBody(
  records: Map<number, PdbRecord>,
  typeIndex: number,
  indent: number,
  baseOffset: number,
  _isRoot: boolean,
): string {
  const rec = records.get(typeIndex)!;
  if ((rec.sizeof ?? 0) === 0 && rec.kind !== "enum") {
    // bodyless struct/union (e.g. forward-declared opaque)
    const fl = rec.fields != null ? records.get(rec.fields) : undefined;
    if (!fl || (fl.data ?? []).length === 0) return "";
  }

  const fl = rec.fields != null ? records.get(rec.fields) : undefined;
  const rows = (fl?.data ?? []) as Array<{
    name?: string | null;
    typeIndex?: number;
    offset?: number;
    ordinal?: number;
    bitfieldWidth?: number;
    storageOffset?: number;
    value?: string;
  }>;

  const lines: string[] = [];
  const pad = "    ".repeat(Math.max(0, indent));

  for (const row of rows) {
    // Enum constant row
    if (row.value !== undefined) {
      const last = rows.indexOf(row) === rows.length - 1;
      lines.push(`${pad}${row.name} = ${row.value}${last ? "" : ","}`);
      continue;
    }

    const fieldTi = row.typeIndex ?? UNKNOWN_TI;
    const fieldRec = records.get(fieldTi);
    const declOffset = (row.offset ?? 0) + baseOffset;

    // Nested anonymous aggregate member: inline it
    if (fieldRec && isAggregateKind(fieldRec.kind) && !fieldRec.name) {
      const inner = renderAggregateBody(records, fieldTi, indent + 1, baseOffset + (row.offset ?? 0), false);
      lines.push(`${pad}${fieldRec.kind}`);
      lines.push(`${pad}{`);
      lines.push(inner);
      lines.push(`${pad}};`);
      continue;
    }

    // Pointer-to-anonymous-aggregate member: the multi-line deref shape
    // "struct\n{\n <fields>\n}* Name;" (FieldBuilder pointer rule)
    if (fieldRec?.kind === "pointer") {
      const ptTi = fieldRec.underlying_type ?? UNKNOWN_TI;
      const pt = records.get(ptTi);
      if (pt && isAggregateKind(pt.kind) && !pt.name) {
        const inner = renderAggregateBody(records, ptTi, indent + 1, baseOffset + (row.offset ?? 0), false);
        lines.push(`${pad}${pt.kind}`);
        lines.push(`${pad}{`);
        lines.push(inner);
        const line = `${pad}}* ${row.name ?? ""};`;
        lines.push(line + offsetComment(line) + hex(declOffset));
        continue;
      }
    }

    // Named aggregate member: REF with modifiers
    if (fieldRec && isAggregateKind(fieldRec.kind) && fieldRec.name) {
      const mod = modifierOf(fieldRec);
      const line = `${pad}${mod}${fieldRec.kind} ${fieldRec.name} ${row.name ?? ""};`;
      lines.push(line + offsetComment(line) + hex(declOffset));
      continue;
    }

    // Function-pointer member
    if (fieldRec?.kind === "procedure") {
      const fn = renderNode(records, fieldTi, indent, baseOffset, false);
      const line = `${pad}${fn.replace("(%FIELD%)", `(${row.name ?? ""})`)}` + ";";
      lines.push(line + offsetComment(line) + hex(declOffset));
      continue;
    }

    // Array / pointer / base member
    let decl = renderNode(records, fieldTi, indent, baseOffset, false);
    let line: string;
    if (fieldRec?.kind === "array") {
      // dimension suffix goes AFTER the field name: "TYPE Name[N];"
      const dims = (fieldRec.data ?? []).map(Number);
      const dimSuffix = dims.map((d) => `[${d}]`).join("");
      line = `${pad}${decl} ${row.name ?? ""}${dimSuffix};`;
    } else if (fieldRec?.kind === "pointer") {
      line = `${pad}${decl}${row.name ? " " + row.name : ""};`;
    } else if (row.bitfieldWidth !== undefined) {
      // the underlying type renders plainly; width after the name
      const underTi = row.typeIndex ?? UNKNOWN_TI;
      const under = records.get(underTi);
      const underDecl = under ? renderNode(records, underTi, indent, baseOffset, false) : decl;
      line = `${pad}${underDecl} ${row.name ?? ""}:${row.bitfieldWidth};`;
    } else {
      line = `${pad}${decl} ${row.name ?? ""};`;
    }
    lines.push(line + offsetComment(line) + hex(declOffset));
  }

  return lines.join("\n");
}

function offsetComment(line: string): string {
  // FieldBuilder.retSpaces (:29): for length <= 75, emit (75 - length + 1)
  // spaces then "//0x"; longer lines get a single space. This is the exact
  // quirk that aligns every offset comment at the same column.
  const len = line.length;
  if (len <= 75) {
    return " ".repeat(76 - len) + "//0x";
  }
  return " //0x";
}

function hex(n: number): string {
  return n.toString(16);
}
