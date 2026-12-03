import { Change, ChangeKind } from "./TypeDiffer.js";
import { parseVersion, winverIs, winverMacro } from "./TimelinePseudocode.js";

/**
 * Type-diff pseudocode — transcription of the Java reference
 * (java/.../api/diff/DiffPseudocode.java): per-build accessor expressions for
 * moved fields, an insertion explanation derived from offset shifts, and
 * added/removed/type-changed notes. Pure text, no language-specific claims.
 *
 * The reference guards each branch with `build == <version>`; that is not
 * valid C, so the same claim is expressed through WINVER_IS.
 */

export interface PseudocodeContext {
  fromBuild: string;
  toBuild: string;
  typeName: string;
  fromSize?: number | null;
  toSize?: number | null;
}

export function generateDiffPseudocode(ctx: PseudocodeContext, changes: Change[]): string {
  const out: string[] = [];

  out.push(`// ${ctx.typeName}: layout comparison`);
  out.push(`//   from: ${ctx.fromBuild}${sizeSuffix(ctx.fromSize)}`);
  out.push(`//   to:   ${ctx.toBuild}${sizeSuffix(ctx.toSize)}`);
  if (ctx.fromSize != null && ctx.toSize != null && ctx.fromSize !== ctx.toSize) {
    const delta = ctx.toSize - ctx.fromSize;
    out.push(
      `// sizeof changed by ${delta >= 0 ? "+" : ""}${delta} bytes ` +
        `(0x${hex(ctx.fromSize)} -> 0x${hex(ctx.toSize)})`,
    );
  }

  if (changes.length === 0) {
    out.push("");
    out.push("// No differences between builds.");
    return out.join("\n") + "\n";
  }

  const moved = changes.filter((c) => c.kind === ChangeKind.MOVED);
  const added = changes.filter((c) => c.kind === ChangeKind.ADDED);
  const removed = changes.filter((c) => c.kind === ChangeKind.REMOVED);
  const typed = changes.filter(
    (c) =>
      c.kind === ChangeKind.TYPE_CHANGED ||
      c.kind === ChangeKind.BITFIELD_CHANGED ||
      c.kind === ChangeKind.VALUE_CHANGED,
  );

  insertionAnalysis(out, added, moved);
  branch(out, ctx, moved, typed);
  notes(out, added, removed, typed);
  return out.join("\n") + "\n";
}

function sizeSuffix(size: number | null | undefined): string {
  return size != null ? ` (sizeof 0x${hex(size)})` : "";
}

/**
 * A contiguous shift of every field at/after an offset, matching an inserted
 * field at that offset, reads as an insertion rather than N unrelated moves.
 */
function insertionAnalysis(out: string[], added: Change[], moved: Change[]): void {
  if (added.length === 0 && moved.length === 0) return;
  for (const add of added) {
    if (add.toOffset == null) continue;
    const insertAt = add.toOffset;
    const shifted = moved.filter((m) => m.fromOffset != null && m.fromOffset >= insertAt);
    if (shifted.length === 0) continue;

    const deltas = shifted.map((c) => c.offsetDelta ?? 0);
    const uniform = deltas.every((d) => d === deltas[0]) ? deltas[0]! : null;
    const insertedType = add.toType == null ? "" : `${add.toType} `;
    out.push("");
    let line =
      `// A new field (${insertedType}) was inserted at 0x${hex(insertAt)}; ` +
      `every field at or after 0x${hex(insertAt)} shifted`;
    if (uniform != null) line += ` uniformly by ${uniform >= 0 ? "+" : ""}${uniform} bytes`;
    out.push(line + ".");
  }
}

function branch(out: string[], ctx: PseudocodeContext, moved: Change[], typed: Change[]): void {
  if (moved.length === 0 && typed.length === 0) return;

  // A diff establishes exactly two builds: these offsets at `to`, those at
  // `from`. It says nothing about the builds between or after them, so the
  // guard is EQUALITY. The timeline's WINVER_AT_LEAST is a different claim —
  // there each threshold is a real change point (a state's `from`), which a
  // diff of two arbitrary builds has no way to know. `build == 10.0.x.y` is
  // not valid C either, hence the macro.
  const to = parseVersion(ctx.toBuild);
  const from = parseVersion(ctx.fromBuild);
  if (to == null || from == null) return;

  out.push("");
  out.push(winverMacro("is"));
  out.push("");
  out.push(`if (${winverIs(to)}) {`);
  for (const c of typed) {
    if (c.kind === ChangeKind.TYPE_CHANGED && c.detail === "whole type removed") continue;
    out.push(`    // ${c.path}: ${c.fromType ?? "?"} -> ${c.toType ?? "?"}`);
  }
  for (const c of moved) {
    const last = lastSegment(c.path);
    out.push(
      `    ${camel(last)} = *(typeof(${last})*)(base + 0x${hex(c.toOffset ?? 0)});`,
    );
  }
  out.push(`} else if (${winverIs(from)}) {`);
  for (const c of moved) {
    const last = lastSegment(c.path);
    out.push(
      `    ${camel(last)} = *(typeof(${last})*)(base + 0x${hex(c.fromOffset ?? 0)});`,
    );
  }
  out.push("}");
}

function notes(out: string[], added: Change[], removed: Change[], typed: Change[]): void {
  if (added.length > 0) {
    out.push("");
    out.push("// Added:");
    for (const c of added) {
      let line = `//   + ${c.path}`;
      if (c.toOffset != null) line += ` @ 0x${hex(c.toOffset)}`;
      if (c.toType != null) line += ` (${c.toType})`;
      out.push(line);
    }
  }
  if (removed.length > 0) {
    out.push("");
    out.push("// Removed:");
    for (const c of removed) {
      let line = `//   - ${c.path}`;
      if (c.fromOffset != null) line += ` @ 0x${hex(c.fromOffset)}`;
      if (c.fromType != null) line += ` (${c.fromType})`;
      out.push(line);
    }
  }
  if (typed.length > 0) {
    out.push("");
    out.push("// Type/value changes:");
    for (const c of typed) {
      let line = `//   ~ ${c.path}: ${c.fromType ?? "?"} -> ${c.toType ?? "?"}`;
      if (c.detail != null) line += ` (${c.detail})`;
      out.push(line);
    }
  }
}

/** Identifier for the leaf of a differ path ("Flink", "<anon>", "*"). */
export function lastSegment(path: string): string {
  const cleaned = path.replace(/\*/g, "").replace(/\./g, "");
  const lt = cleaned.lastIndexOf("<");
  const tail = lt >= 0 ? cleaned.slice(lt + 1) : cleaned;
  return tail.length > 0 ? tail : "field";
}

/** The leaf as a usable variable name (lower-cased first character). */
export function camel(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9]/g, "");
  if (cleaned.length === 0) return "field";
  return cleaned[0]!.toLowerCase() + cleaned.slice(1);
}

function hex(n: number): string {
  return n.toString(16);
}
