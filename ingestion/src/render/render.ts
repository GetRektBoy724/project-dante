import type { Record as PdbRecord } from "@dante/shared";
import { isPrimitiveIndex, primitiveRecord, primitiveSize } from "@dante/shared";

/**
 * Renderer — port of FieldBuilder.java's emission rules (java/src/main/
 * java/com/vergiliusproject/FieldBuilder.java).
 *
 * The INFERENCE layer (findDuplicates/getSizeOfUnion/getFirstPieceOfStruct/
 * printUnionFields) is PORTED, not deleted: CodeView flattens anonymous
 * unions into the parent struct's fieldlist as same-offset rows, so the
 * `union { … struct { bitfields } };` reconstruction that Vergilius shows
 * is derived here from real offsets + bitfield widths.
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
 *  - Struct bodies: all rows sharing one offset render inside
 *    `union { … };`; a run of bitfield rows becomes a `struct { … };` arm.
 *  - Union bodies: printUnionFields' offset-change quirk (a struct block
 *    opens when consecutive members' offsets differ, closes at the next
 *    change or the last member).
 */

export interface RenderInput {
  records: Map<number, PdbRecord>;
}

const UNKNOWN_TI = -1;

interface NamedTypeRef {
  refKind: "struct" | "union" | "enum";
  name: string;
}

interface Row {
  name?: string | null;
  /** "bitfield" | "nested" | "unhandled-member" for non-member rows. */
  kind?: string;
  typeIndex?: number;
  offset?: number;
  ordinal?: number;
  bitfieldWidth?: number;
  storageOffset?: number;
  value?: string;
}

/**
 * Bitfield resolution, both shapes: (a) rows carrying bitfieldWidth inline
 * (flatten/fixture path), (b) rows whose typeIndex points at a standalone
 * bitfield record (raw envelope path — data is [length, position]).
 */
function bitfieldInfo(
  records: Map<number, PdbRecord>,
  row: Row,
): { underlyingTi: number; width: number; position?: number } | null {
  if (row.bitfieldWidth != null) {
    const rowAny = row as Row & { bitfieldPosition?: number };
    return {
      underlyingTi: row.typeIndex ?? UNKNOWN_TI,
      width: row.bitfieldWidth,
      position: rowAny.bitfieldPosition,
    };
  }
  const rec = lookup(records, row.typeIndex ?? UNKNOWN_TI);
  if (rec?.kind === "bitfield") {
    const width = Number(rec.data?.[0] ?? 0);
    const position = rec.data?.[1] != null ? Number(rec.data?.[1]) : undefined;
    return { underlyingTi: rec.underlying_type ?? UNKNOWN_TI, width, position };
  }
  return null;
}

/**
 * CodeView names compiler-generated anonymous aggregates "<unnamed-tag>"
 * (and namespaces "<anonymous-namespace>"); C++ compiland PDBs (win32k)
 * scope them as "_OWNER::<unnamed-type-Member>" — the tag sits in the final
 * path segment, not at position 0. Treat them as anonymous so the body
 * inlines instead of rendering an un-lexable scoped name.
 */
function isAnonymousName(name: string | null | undefined): boolean {
  if (name == null) return true;
  if (name === "<anonymous-namespace>") return true;
  const segment = name.slice(name.lastIndexOf(":") + 1);
  return segment.startsWith("<unnamed");
}

function isAggregateKind(kind: string): boolean {
  return kind === "struct" || kind === "union" || kind === "enum";
}

function modifierOf(rec: PdbRecord): string {
  if (rec.isVolatile) return "volatile ";
  return "";
}

/**
 * Record lookup with primitive synthesis: TPI indexes < 0x1000 are
 * CodeView primitives (never stream records) — synthesize the equivalent
 * base/pointer record so members like `ULONG Flags2` or `VOID* Ptr`
 * resolve.
 */
/**
 * Forward-declaration indirection: C++ compiland PDBs (win32k) point members
 * at the FORWARD DECL of a scoped type instead of its definition; kernel
 * PDBs reference definitions directly. Bodies and sizes live on the
 * definition, so lookups must follow fwd -> def. Memoized per records map:
 * renderType is called once per published type against the same map.
 */
const fwdToDefCache = new WeakMap<Map<number, PdbRecord>, Map<number, number>>();

function fwdToDefOf(records: Map<number, PdbRecord>): Map<number, number> {
  const hit = fwdToDefCache.get(records);
  if (hit) return hit;
  const nameToDef = new Map<string, number>();
  const nameToFwd = new Map<string, number>();
  for (const r of records.values()) {
    if (!r.name) continue;
    if (r.kind !== "struct" && r.kind !== "union" && r.kind !== "enum") continue;
    if (r.forwardDecl) nameToFwd.set(r.name, r.typeIndex);
    else nameToDef.set(r.name, r.typeIndex);
  }
  const map = new Map<number, number>();
  for (const [name, defTi] of nameToDef) {
    const fwdTi = nameToFwd.get(name);
    if (fwdTi !== undefined) map.set(fwdTi, defTi);
  }
  fwdToDefCache.set(records, map);
  return map;
}

function lookup(records: Map<number, PdbRecord>, typeIndex: number): PdbRecord | undefined {
  const fwdToDef = fwdToDefOf(records);
  let ti = typeIndex;
  // follow at most a few fwd hops; a cycle or an unresolvable fwd falls
  // through to the raw record, which renders as the bodyless form
  for (let hop = 0; hop < 4; hop++) {
    const next = fwdToDef.get(ti);
    if (next === undefined) break;
    ti = next;
  }
  const rec = records.get(ti);
  if (rec) return rec;
  if (isPrimitiveIndex(typeIndex)) {
    const prim = primitiveRecord(typeIndex);
    if (prim) return prim as PdbRecord;
  }
  return undefined;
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
  const rec = lookup(records, typeIndex);
  if (!rec) return `/* unresolved 0x${typeIndex.toString(16)} */`;

  switch (rec.kind) {
    case "base":
      return modifierOf(rec) + (rec.name ?? "void");

    case "pointer": {
      const targetTi = rec.underlying_type ?? UNKNOWN_TI;
      const target = lookup(records, targetTi);
      // Pointer to a NAMED aggregate: "struct NAME*" REF
      if (target && isAggregateKind(target.kind) && !isAnonymousName(target.name)) {
        return `${target.kind} ${target.name}*${modifierOf(rec).trim() ? " " + modifierOf(rec).trim() : ""}`;
      }
      // Pointer to anonymous aggregate: the multi-line inline shape
      // "struct\n{\n ... \n}* Name;" (FieldBuilder pointer-deref rule)
      if (target && isAggregateKind(target.kind)) {
        return `${target.kind}\n{\n`;
      }
      // Function pointer: FieldBuilder prints "RET (Name)(args)" with no star
      if (target?.kind === "procedure") {
        return renderNode(records, targetTi, indent, baseOffset, false);
      }
      // Otherwise: render the target then append "*"
      const inner = renderNode(records, targetTi, indent, baseOffset, false);
      return inner + "*";
    }

    case "modifier": {
      // const is never rendered (getModifier quirk); volatile prefixes
      // bases ("volatile ULONG") and suffixes pointers ("struct X* volatile")
      const innerTi = rec.underlying_type ?? UNKNOWN_TI;
      const inner = renderNode(records, innerTi, indent, baseOffset, false);
      if (!rec.isVolatile) return inner;
      const target = lookup(records, innerTi);
      if (target?.kind === "pointer") return `${inner} volatile`;
      return `volatile ${inner}`;
    }

    case "array": {
      // element type only; dimensions attach at the FIELD-NAME site
      // ("WCHAR Buffer[64]"), so the member line owns the suffix
      const elTi = rec.underlying_type ?? UNKNOWN_TI;
      return renderNode(records, elTi, indent, baseOffset, false);
    }

    case "procedure": {
      // return type + args; args have fabricated names; retval carries a
      // trailing space (the golden "VOID (Cb)(...)" shape). data is
      // [arglist index, parameter count]; the arglist record holds the
      // argument type indexes.
      const retTi = rec.underlying_type ?? UNKNOWN_TI;
      // a return type that is itself an unnamed function pointer fills its
      // own placeholder with "(*)" so it never leaks to the output
      const ret = renderNode(records, retTi, indent, baseOffset, false).replace("(%FIELD%)", "(*)") + " ";
      // arg shapes seen in the wild: [arglistTi, count] from the CLI,
      // and the raw argument type indexes (fixtures / legacy envelopes)
      const data = (rec.data ?? []).map(Number);
      const argRec = data.length > 0 ? lookup(records, data[0] ?? UNKNOWN_TI) : undefined;
      const args = (argRec?.kind === "arglist" ? (argRec.data ?? []).map(Number) : data)
        // T_NOTYPE (index 0) is an unspecified/void parameter slot, not a
        // type: older PDBs emit a lone 0 in the arglist for `f(void)`.
        // Rendering it leaked "/* unresolved 0x0 */" into real C.
        .filter((ti) => ti !== 0);
      const argList = args
        .map((ti, i) => {
          // a function pointer in argument position has no field name: "(*)"
          const argDecl = renderNode(records, ti, indent, baseOffset, false).replace("(%FIELD%)", "(*)");
          return `${argDecl} arg${i + 1}`;
        })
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
      if (!isAnonymousName(rec.name)) {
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
  const rec = lookup(records, typeIndex)!;
  // Enums carry sizeof: null from the CLI — derive it from the underlying
  // primitive (or record) so the header reads "//0x4 bytes (sizeof)".
  let sizeOf = rec.sizeof ?? 0;
  if (rec.kind === "enum" && sizeOf === 0 && rec.underlying_type != null) {
    const u = rec.underlying_type;
    sizeOf = isPrimitiveIndex(u)
      ? primitiveSize(u)
      : (lookup(records, u)?.sizeof ?? 0);
  }
  const header = `//0x${sizeOf.toString(16)} bytes (sizeof)\n`;

  if (rec.kind === "enum") {
    // Bodyless enum: the size header is STILL emitted (FieldBuilder prints
    // it unconditionally at top level), then "enum NAME;"
    const fl = rec.fields != null ? records.get(rec.fields) : undefined;
    const constants = (fl?.data ?? []) as { name?: string; value?: string }[];
    if (sizeOf === 0 || constants.length === 0) {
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

/**
 * Renders the body of a struct/union (or an enum's constant list).
 *
 * STRUCT bodies (FieldBuilder.recStructProcessing + printUnionFields
 * reconstruction): every set of rows sharing one offset renders inside
 * `union { … };` (anonymous unions are flattened by CodeView into
 * same-offset rows); a run of bitfield rows within the group becomes a
 * `struct { TYPE name:width; … };` arm. Rows whose member occupies zero
 * bytes never join a group (zero-length arrays share offsets with the
 * next real member without union semantics).
 *
 * UNION bodies (printUnionFields): members render flat, but consecutive
 * members whose offsets differ open a `struct { … };` block (the Java
 * "beginning" quirk, union02 golden).
 */
function renderAggregateBody(
  records: Map<number, PdbRecord>,
  typeIndex: number,
  indent: number,
  baseOffset: number,
  _isRoot: boolean,
): string {
  const rec = lookup(records, typeIndex)!;
  if ((rec.sizeof ?? 0) === 0 && rec.kind !== "enum") {
    // bodyless struct/union (e.g. forward-declared opaque)
    const fl = rec.fields != null ? records.get(rec.fields) : undefined;
    if (!fl || (fl.data ?? []).length === 0) return "";
  }

  const fl = rec.fields != null ? records.get(rec.fields) : undefined;
  // Declaration rows (LF_NESTTYPE) and marker rows (methods, base classes)
  // are not fields — vergilize's toFieldRef skips them; the renderer reads
  // the raw fieldlist and must skip the same rows or they render as
  // "/* unresolved 0x-1 */" placeholders.
  const rows = ((fl?.data ?? []) as Row[]).filter(
    (r) => r.kind !== "nested" && r.kind !== "unhandled-member",
  );

  if (rec.kind === "union") {
    return renderUnionBody(records, rows, indent, baseOffset);
  }
  return renderStructBody(records, rows, indent, baseOffset);
}

function renderStructBody(
  records: Map<number, PdbRecord>,
  rows: Row[],
  indent: number,
  baseOffset: number,
): string {
  const pad = "    ".repeat(Math.max(0, indent));

  // Enum constant rows (this body belongs to a top-level enum)
  if (rows.length > 0 && rows[0].value !== undefined) {
    const lines: string[] = [];
    for (const row of rows) {
      const last = rows.indexOf(row) === rows.length - 1;
      lines.push(`${pad}${row.name} = ${row.value}${last ? "" : ","}`);
    }
    return lines.join("\n");
  }

  const lines: string[] = [];
  const structFields = [...rows];

  while (structFields.length > 0) {
    const val = structFields[0].offset ?? 0;
    const dupl = findDuplicates(records, structFields, val);

    if (dupl.length <= 1) {
      // single field: render and remove just it (no union semantics)
      lines.push(...renderMemberLines(records, structFields[0], pad, indent, baseOffset));
      structFields.shift();
      continue;
    }

    // getFirstPieceOfStruct: the union's extent reaches from the first
    // duplicate to maxPossibleOffset (max member end - 1); arms split at
    // the duplicate boundaries. A bitfield run collapses into the arm
    // holding its first row.
    const sizeOfUnion = Math.max(
      ...dupl.slice(1).map((i) => memberSize(records, structFields[i - 1]) + (structFields[i - 1].offset ?? 0)),
    );
    const maxPossibleOffset = sizeOfUnion - 1;

    let bottomBorder = dupl[dupl.length - 1];
    for (let k = bottomBorder + 1; k < structFields.length; k++) {
      if ((structFields[k].offset ?? 0) > maxPossibleOffset) {
        bottomBorder = k - 1;
        break;
      } else {
        bottomBorder++;
      }
    }

    // arm ranges: [dupl[0]..dupl[1]), [dupl[1]..dupl[2]), …, [dupl.last..bottomBorder]
    const armRanges: Array<[number, number]> = [];
    for (let j = 0; j < dupl.length - 1; j++) armRanges.push([dupl[j], dupl[j + 1]]);
    armRanges.push([dupl[dupl.length - 1], bottomBorder + 1]);

    const armPad = pad + "    ";
    lines.push(`${pad}union`);
    lines.push(`${pad}{`);
    for (const [start, endExclusive] of armRanges) {
      const arm = structFields.slice(start, endExclusive);
      if (arm.length > 1) {
        // Java recStructProcessing recurses inside struct arms: nested
        // unions/bitfields in the arm are reconstructed the same way
        lines.push(`${armPad}struct`);
        lines.push(`${armPad}{`);
        lines.push(renderStructBody(records, arm, indent + 2, baseOffset));
        lines.push(`${armPad}};`);
      } else {
        lines.push(...renderMemberLines(records, arm[0], armPad, indent + 1, baseOffset));
      }
    }
    lines.push(`${pad}};`);

    structFields.splice(0, bottomBorder + 1);
  }

  return lines.join("\n");
}

/**
 * FieldBuilder.findDuplicates: indexes of rows at `val`'s offset; a
 * bitfield row's consecutive run collapses into the single entry that
 * found it (Java: isBitField(name) skips ahead).
 */
function findDuplicates(records: Map<number, PdbRecord>, list: Row[], val: number): number[] {
  const dupl: number[] = [];
  for (let i = 0; i < list.length; i++) {
    if ((list[i].offset ?? 0) === val) {
      dupl.push(i);
      if (bitfieldInfo(records, list[i]) != null) {
        while (i + 1 < list.length && bitfieldInfo(records, list[i + 1]) != null) {
          i++;
        }
      }
    }
  }
  if (dupl.length <= 1) dupl.length = 0;
  return dupl;
}

function renderUnionBody(
  records: Map<number, PdbRecord>,
  rows: Row[],
  indent: number,
  baseOffset: number,
): string {
  const pad = "    ".repeat(Math.max(0, indent));
  const lines: string[] = [];
  let beginning = false; // printUnionFields' "beginning of a nested structure"

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const off = row.offset ?? 0;
    const isLast = i === rows.length - 1;

    if (isLast) {
      if (beginning) {
        lines.push(`${pad}};`);
        lines.push(...renderMemberLines(records, row, pad, indent, baseOffset));
      } else {
        lines.push(...renderMemberLines(records, row, pad, indent, baseOffset));
      }
      break;
    }

    const nextOff = rows[i + 1].offset ?? 0;
    if (off === nextOff) {
      lines.push(...renderMemberLines(records, row, pad, indent, baseOffset));
    } else if (!beginning) {
      // open a struct block; the member renders one level deeper
      beginning = true;
      const member = renderMemberLines(records, row, pad + "    ", indent + 1, baseOffset);
      lines.push(`${pad}struct`);
      lines.push(`${pad}{`);
      lines.push(...member);
    } else {
      // close the block after this member
      beginning = false;
      lines.push(...renderMemberLines(records, row, pad + "    ", indent + 1, baseOffset));
      lines.push(`${pad}};`);
    }
  }

  return lines.join("\n");
}

/**
 * One member's line(s): nested anonymous aggregates, pointers to them,
 * named aggregates, function pointers, arrays, bitfields, plain members.
 */
function renderMemberLines(
  records: Map<number, PdbRecord>,
  row: Row,
  pad: string,
  indent: number,
  baseOffset: number,
): string[] {
  const fieldTi = row.typeIndex ?? UNKNOWN_TI;
  const fieldRec = lookup(records, fieldTi);
  const declOffset = (row.offset ?? 0) + baseOffset;
  const lines: string[] = [];

  // Nested anonymous aggregate member: inline it. The member name (when
  // present) attaches after the closing brace: "} MitigationFlagsValues;"
  if (fieldRec && isAggregateKind(fieldRec.kind) && isAnonymousName(fieldRec.name)) {
    const inner = renderAggregateBody(records, fieldTi, indent + 1, baseOffset + (row.offset ?? 0), false);
    lines.push(`${pad}${fieldRec.kind}`);
    lines.push(`${pad}{`);
    lines.push(inner);
    const line = `${pad}}${row.name ? " " + row.name : ""};`;
    lines.push(line + offsetComment(line) + hex(declOffset));
    return lines;
  }

  // Pointer-to-anonymous-aggregate member: the multi-line deref shape
  // "struct\n{\n <fields>\n}* Name;" (FieldBuilder pointer rule)
  if (fieldRec?.kind === "pointer") {
    const ptTi = fieldRec.underlying_type ?? UNKNOWN_TI;
    const pt = lookup(records, ptTi);
    if (pt && isAggregateKind(pt.kind) && !pt.name) {
      const inner = renderAggregateBody(records, ptTi, indent + 1, baseOffset + (row.offset ?? 0), false);
      lines.push(`${pad}${pt.kind}`);
      lines.push(`${pad}{`);
      lines.push(inner);
      const line = `${pad}}* ${row.name ?? ""};`;
      lines.push(line + offsetComment(line) + hex(declOffset));
      return lines;
    }
  }

  // Bitfield member outside a run (a lone bitfield row)
  if (bitfieldInfo(records, row) != null) {
    return renderBitfieldLine(records, row, pad, baseOffset);
  }

  // Function pointer: "RET (*Name)(args);" — the name sits inside "(*…)"
  const fnTarget =
    fieldRec?.kind === "procedure"
      ? fieldTi
      : fieldRec?.kind === "pointer" &&
          lookup(records, fieldRec.underlying_type ?? UNKNOWN_TI)?.kind === "procedure"
        ? (fieldRec.underlying_type ?? UNKNOWN_TI)
        : null;
  if (fnTarget != null) {
    // direct function member renders "(Name)"; a function POINTER "( *Name)"
    const field = fieldRec?.kind === "procedure" ? `(${row.name ?? ""})` : `(*${row.name ?? ""})`;
    const fn = renderNode(records, fnTarget, indent, baseOffset, false);
    const line = `${pad}${fn.replace("(%FIELD%)", field)};`;
    lines.push(line + offsetComment(line) + hex(declOffset));
    return lines;
  }

  // Named aggregate member: REF with modifiers
  if (fieldRec && isAggregateKind(fieldRec.kind) && !isAnonymousName(fieldRec.name)) {
    const mod = modifierOf(fieldRec);
    const line = `${pad}${mod}${fieldRec.kind} ${fieldRec.name} ${row.name ?? ""};`;
    lines.push(line + offsetComment(line) + hex(declOffset));
    return lines;
  }

  // Array / pointer / base member
  const decl = renderNode(records, fieldTi, indent, baseOffset, false);
  let line: string;
  if (fieldRec?.kind === "array") {
    // dimension suffix goes AFTER the field name: "TYPE Name[N];"
    // dims are element counts (the CLI normalizes LF_ARRAY byte sizes)
    const dims = (fieldRec.data ?? []).map(Number);
    const dimSuffix = dims.map((d) => `[${d}]`).join("");
    const elTi = fieldRec.underlying_type ?? UNKNOWN_TI;
    const elRec = lookup(records, elTi);
    const elFn =
      elRec?.kind === "procedure"
        ? elTi
        : elRec?.kind === "pointer" &&
            lookup(records, elRec.underlying_type ?? UNKNOWN_TI)?.kind === "procedure"
          ? (elRec.underlying_type ?? UNKNOWN_TI)
          : null;
    if (elFn != null) {
      // array of function pointers: "RET (*Name[N])(args);"
      const fn = renderNode(records, elFn, indent, baseOffset, false);
      line = `${pad}${fn.replace("(%FIELD%)", `(*${row.name ?? ""}${dimSuffix})`)};`;
    } else {
      line = `${pad}${decl} ${row.name ?? ""}${dimSuffix};`;
    }
  } else if (fieldRec?.kind === "pointer") {
    line = `${pad}${decl}${row.name ? " " + row.name : ""};`;
  } else {
    line = `${pad}${decl} ${row.name ?? ""};`;
  }
  lines.push(line + offsetComment(line) + hex(declOffset));
  return lines;
}

function renderBitfieldLine(
  records: Map<number, PdbRecord>,
  row: Row,
  pad: string,
  baseOffset: number,
): string[] {
  const info = bitfieldInfo(records, row);
  const ti = info?.underlyingTi ?? (row.typeIndex ?? UNKNOWN_TI);
  const decl = renderNode(records, ti, 0, baseOffset, false);
  const line = `${pad}${decl} ${row.name ?? ""}:${info?.width ?? 0};`;
  // the storage-unit bit range, when known: two members can share the
  // unit's byte offset yet occupy different bits — the C declaration
  // cannot express that, so it rides as a comment
  const annotated =
    info?.position != null
      ? line.replace(/;$/, `; /* bits ${info.position}-${info.position + info.width - 1} */`)
      : line;
  return [annotated + offsetComment(line) + hex((row.offset ?? 0) + baseOffset)];
}


/**
 * name → defined sizeof, for resolving forward declarations (which carry
 * sizeof 0) during union-extent computation. Memoized per records map.
 */
const sizeIndexCache = new WeakMap<Map<number, PdbRecord>, Map<string, number>>();
function sizeIndex(records: Map<number, PdbRecord>): Map<string, number> {
  let idx = sizeIndexCache.get(records);
  if (!idx) {
    idx = new Map();
    for (const r of records.values()) {
      if (r.name && !(r as { forwardDecl?: boolean }).forwardDecl && (r.sizeof ?? 0) > 0) {
        idx.set(r.name, r.sizeof as number);
      }
    }
    sizeIndexCache.set(records, idx);
  }
  return idx;
}

/** A member's occupied byte size (zero ⇒ it never joins an offset group). */
function memberSize(records: Map<number, PdbRecord>, row: Row): number {
  const ti = row.typeIndex ?? UNKNOWN_TI;
  const rec = records.get(ti) ?? lookup(records, ti);
  if (!rec) return 0;
  // a real stream record wins over the primitive table even at low indexes
  if (rec.kind === "base" && !records.has(ti)) return primitiveSize(ti);
  switch (rec.kind) {
    case "pointer":
      return 8;
    case "base":
    case "struct":
    case "union":
    case "enum": {
      const size = rec.sizeof ?? 0;
      if (size > 0) return size;
      // forward declaration: resolve through the same-named definition
      return rec.name ? (sizeIndex(records).get(rec.name) ?? 0) : 0;
    }
    case "array": {
      const el = rec.underlying_type ?? UNKNOWN_TI;
      const elSize = memberSize(records, { typeIndex: el });
      const dims = (rec.data ?? []).map(Number);
      const count = dims.reduce((a, b) => a * b, 1);
      return elSize * count;
    }
    default:
      return rec.sizeof ?? 0;
  }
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
