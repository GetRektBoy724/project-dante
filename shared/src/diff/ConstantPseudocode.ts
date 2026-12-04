import type { SymbolChange } from "./SymbolDiffer.js";
import type { FieldPathChange } from "../fieldpaths.js";
import { parseVersion, winverIs, winverMacro } from "./TimelinePseudocode.js";

/**
 * Build-aware constant pseudocode for the whitelisted diffs.
 *
 * A symbol diff answers "what RVA does KiServiceTable have in each build"; a
 * field diff answers "what offset does _EPROCESS.Pcb.DirectoryTableBase have".
 * Both are the same shape — one constant per build — so both render as a
 * lookup function the caller can paste and adjust, plus a header recording the
 * delta they should know about.
 *
 * The Java reference has no equivalent: its pseudocode covers type diffs and
 * timelines. This extends the same conventions (header comment, newest-first
 * dispatch, notes) to the two whitelisted diff modes.
 */

export interface ConstantBuild {
  label: string;
  /** The constant in this build, or null when it does not resolve. */
  value: number | null;
  note?: string;
}

function hex(n: number): string {
  return n.toString(16);
}

export function ident(spec: string): string {
  const cleaned = spec.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "value";
}

function header(lines: string[], title: string, builds: ConstantBuild[]): void {
  lines.push(`// ${title}`);
  for (const b of builds) {
    const v = b.value == null ? "unresolved" : `0x${hex(b.value)}`;
    lines.push(`//   ${b.label}: ${v}${b.note ? ` (${b.note})` : ""}`);
  }
}

/**
 * A symbol can be present in both builds without its RVA having been
 * compared: movement is opt-in (`rva=1`). That is not "absent", and emitting
 * a lookup that returns 0 for it would tell a caller the symbol does not
 * exist. Report what is actually known — the value in the newer build.
 */
function presenceOnlySymbol(lines: string[], build: string, rva: number | undefined): void {
  lines.push("// present in both builds; RVA movement not compared (add rva=1)");
  if (rva != null) lines.push(`//   ${build}: 0x${hex(rva)}`);
}

/** True when `dispatch` will emit a lookup function rather than a #define. */
function needsDispatch(builds: ConstantBuild[]): boolean {
  const known = builds.filter((b) => b.value != null);
  return known.length > 0 && !known.every((b) => b.value === known[0]!.value);
}

/**
 * Builds the value-per-build lookup. The preamble is NOT emitted here: one
 * document may contain many of these, and repeating the helper before each
 * one is noise. Callers emit it once with `emitPreamble`.
 */
function emitPreamble(lines: string[], any: boolean): void {
  if (!any) return;
  lines.push("", winverMacro("is"));
}

function dispatch(
  lines: string[],
  fnName: string,
  builds: ConstantBuild[],
  returnType: string,
  missing: string,
): void {
  const known = builds.filter((b) => b.value != null);
  lines.push("");

  // one distinct value across every build: the constant IS the answer, so
  // emit it as a constant rather than a lookup that always returns the same
  if (known.length > 0 && known.every((b) => b.value === known[0]!.value)) {
    lines.push(`#define ${fnName.toUpperCase()} 0x${hex(known[0]!.value!)}`);
    return;
  }

  // full versions, not version strings: `build == 10.0.28000.3614` is not a
  // valid C expression, and the build number alone cannot separate two builds
  // of the same line (26100.1301 vs 26100.9974)
  const versions = known
    .map((b) => ({ version: parseVersion(b.label), value: b.value! }))
    .filter((b): b is { version: NonNullable<ReturnType<typeof parseVersion>>; value: number } =>
      b.version != null,
    )
    .sort((a, b) =>
      a.version.build - b.version.build || a.version.ubr - b.version.ubr,
    );

  lines.push(`${returnType} ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);
  if (versions.length === 0) {
    lines.push(`    return ${missing};`);
  } else {
    // newest first so the common case leads
    for (const b of [...versions].reverse()) {
      lines.push(`    if (${winverIs(b.version)}) return 0x${hex(b.value)};`);
    }
    lines.push(`    return ${missing}; // build not in this range`);
  }
  lines.push("}");
}

/**
 * Pseudocode for a symbol diff: the RVA of each requested symbol, per build.
 * RVAs are relative to the image base, so the value is what a caller adds to
 * the loaded module base.
 */
export function generateSymbolPseudocode(from: string, to: string, changes: SymbolChange[]): string {
  const lines: string[] = [];
  const requested = changes.length > 0;

  if (!requested) {
    lines.push("// No symbols requested.");
    return lines.join("\n") + "\n";
  }

  const fnName = changes.length === 1 ? `${ident(changes[0]!.name)}_rva` : "symbol_rva";

  if (changes.length === 1) {
    const c = changes[0]!;
    const builds: ConstantBuild[] = [];
    if (c.fromRva != null) builds.push({ label: from, value: c.fromRva });
    if (c.toRva != null) builds.push({ label: to, value: c.toRva });
    header(lines, `${c.name}: RVA across builds`, builds);

    if (c.kind === "MOVED" && c.rvaDelta != null) {
      lines.push(
        `// moved ${c.rvaDelta >= 0 ? "+" : ""}${c.rvaDelta} ` +
          `(0x${hex(c.fromRva ?? 0)} -> 0x${hex(c.toRva ?? 0)})`,
      );
    } else if (c.kind === "UNCHANGED") {
      if (c.toRva != null) lines.push(`// unchanged: 0x${hex(c.toRva)} in both builds`);
      else presenceOnlySymbol(lines, to, c.rva);
    } else if (c.kind === "NOT_FOUND") {
      lines.push("// not found in either build (check the spelling)");
    }
    // only UNCHANGED-without-RVAs is knowledge-free; a NOT_FOUND symbol still
    // gets its lookup stub, which is the answer it is asking for
    if (c.kind === "UNCHANGED" && builds.length === 0) {
      return lines.join("\n") + "\n";
    }
    emitPreamble(lines, needsDispatch(builds));
    // RVA 0 is a real address (__guard_fids_table in 10240 sits there), so
    // absence must be -1, never 0
    dispatch(lines, fnName, builds, "uintptr_t", "((uintptr_t)-1)");
    return lines.join("\n") + "\n";
  }

  lines.push(`// ${changes.length} symbols: RVA across builds`);
  lines.push(`//   from: ${from}`);
  lines.push(`//   to:   ${to}`);
  const moved = changes.filter((c) => c.kind === "MOVED").length;
  const absent = changes.filter((c) => c.kind === "NOT_FOUND").length;
  if (moved > 0) lines.push(`// ${moved} moved between these builds`);
  if (absent > 0) lines.push(`// ${absent} not found in either build`);

  lines.push("");
  lines.push("// Per-symbol RVAs; each returns 0 when absent.");
  emitPreamble(
    lines,
    changes.some((c) => {
      const b: ConstantBuild[] = [];
      if (c.fromRva != null) b.push({ label: from, value: c.fromRva });
      if (c.toRva != null) b.push({ label: to, value: c.toRva });
      return needsDispatch(b);
    }),
  );
  for (const c of changes) {
    const builds: ConstantBuild[] = [];
    if (c.fromRva != null) builds.push({ label: from, value: c.fromRva });
    if (c.toRva != null) builds.push({ label: to, value: c.toRva });
    const delta =
      c.kind === "MOVED" && c.rvaDelta != null
        ? ` // moved ${c.rvaDelta >= 0 ? "+" : ""}${c.rvaDelta}`
        : c.kind === "NOT_FOUND"
          ? " // not found in either build"
          : "";
    lines.push("");
    lines.push(`// ${c.name}${delta}`);
    if (builds.length === 0) {
      if (c.kind === "UNCHANGED") {
        presenceOnlySymbol(lines, to, c.rva);
        continue;
      }
      lines.push(`uintptr_t ${ident(c.name)}_rva(uint32_t build) {`);
      lines.push("    return 0; // not present in either build");
      lines.push("}");
      continue;
    }
    dispatch(lines, `${ident(c.name)}_rva`, builds, "uintptr_t", "((uintptr_t)-1)");
  }
  return lines.join("\n") + "\n";
}

/**
 * Pseudocode for a field-path diff: the absolute offset of each requested
 * field, per build. Offsets are from the start of the root type, which is what
 * `offsetof` would report.
 */
export function generateFieldPathPseudocode(
  from: string,
  to: string,
  changes: FieldPathChange[],
): string {
  const lines: string[] = [];
  if (changes.length === 0) {
    lines.push("// No field paths requested.");
    return lines.join("\n") + "\n";
  }

  if (changes.length === 1) {
    const c = changes[0]!;
    const builds: ConstantBuild[] = [];
    if (c.fromOffset != null) builds.push({ label: from, value: c.fromOffset });
    if (c.toOffset != null) builds.push({ label: to, value: c.toOffset });
    header(lines, `${c.spec}: offset across builds`, builds);

    if (c.kind === "MOVED" && c.offsetDelta != null) {
      lines.push(
        `// moved ${c.offsetDelta >= 0 ? "+" : ""}${c.offsetDelta} ` +
          `(0x${hex(c.fromOffset ?? 0)} -> 0x${hex(c.toOffset ?? 0)})`,
      );
    } else if (c.kind === "UNCHANGED") {
      lines.push(`// unchanged: 0x${hex(c.toOffset ?? 0)} in both builds`);
    } else if (c.kind === "UNRESOLVED") {
      lines.push(`// ${c.detail ?? "did not resolve in either build"}`);
    }
    if (c.toType != null) lines.push(`// type: ${c.toType}`);
    emitPreamble(lines, needsDispatch(builds));
    dispatch(lines, `${ident(c.spec)}_offset`, builds, "size_t", "SIZE_MAX");
    return lines.join("\n") + "\n";
  }

  lines.push(`// ${changes.length} field paths: absolute offset across builds`);
  lines.push(`//   from: ${from}`);
  lines.push(`//   to:   ${to}`);
  const moved = changes.filter((c) => c.kind === "MOVED").length;
  const unresolved = changes.filter((c) => c.kind === "UNRESOLVED").length;
  if (moved > 0) lines.push(`// ${moved} moved between these builds`);
  if (unresolved > 0) lines.push(`// ${unresolved} did not resolve`);

  lines.push("");
  lines.push("// Offsets are absolute from the start of the root type.");
  emitPreamble(
    lines,
    changes.some((c) => {
      const b: ConstantBuild[] = [];
      if (c.fromOffset != null) b.push({ label: from, value: c.fromOffset });
      if (c.toOffset != null) b.push({ label: to, value: c.toOffset });
      return needsDispatch(b);
    }),
  );
  for (const c of changes) {
    const builds: ConstantBuild[] = [];
    if (c.fromOffset != null) builds.push({ label: from, value: c.fromOffset });
    if (c.toOffset != null) builds.push({ label: to, value: c.toOffset });
    lines.push("");
    const delta =
      c.kind === "MOVED" && c.offsetDelta != null
        ? ` // moved ${c.offsetDelta >= 0 ? "+" : ""}${c.offsetDelta}`
        : c.kind === "UNRESOLVED"
          ? ` // ${c.detail ?? "unresolved"}`
          : c.toType != null
            ? ` // ${c.toType}`
            : "";
    lines.push(`// ${c.spec}${delta}`);
    dispatch(lines, `${ident(c.spec)}_offset`, builds, "size_t", "SIZE_MAX");
  }
  return lines.join("\n") + "\n";
}
