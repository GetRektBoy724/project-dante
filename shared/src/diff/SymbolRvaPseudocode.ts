import { ident } from "./ConstantPseudocode.js";
import { parseVersion } from "../version.js";
import type { RvaLineInfo, RvaRun, SymbolHistory } from "../schema/rva-index.js";

/**
 * Emits the version-dispatch C for one symbol's RVA across the corpus.
 *
 * Semantics (the contract /rva-fn documents):
 *   - answers only within the query's own build line — a condition always
 *     carries `buildNumber == <b>`, so a query can never fall through to the
 *     previous line (the ubr=0 corruption case);
 *   - within a line, the newest observed run at or before the query's ubr;
 *   - observed absence windows are exact guards returning DANTE_RVA_UNKNOWN —
 *     never the stale pre-gap RVA (the type-timeline state-index defect);
 *   - when a symbol is absent through a line's observed end, everything after
 *     its last run in that line is UNKNOWN, observed or not;
 *   - a ubr below the line's earliest observed build answers that run (the
 *     documented floor blessing for callers without a UBR).
 *
 * RVA 0 is a legitimate address (e.g. __guard_fids_table in 10240); only
 * DANTE_RVA_UNKNOWN means "not there" — never 0.
 */

export interface SymbolRvaOptions {
  binary: string;
  arch: string;
  lines: RvaLineInfo[];
  coverage: { builds: number; first: string; last: string };
  format: number;
}

export function symbolRvaFnName(symbol: string, arch: string): string {
  return `${ident(symbol)}_rva_${arch}`;
}

function hex(n: number): string {
  return `0x${n.toString(16)}`;
}

interface LineRun {
  from: number;
  to: number;
  run: RvaRun;
}

/**
 * Runs are VALUE runs — one can span release lines when the RVA holds across
 * them (e.g. __guard_fids_table sits at 0 from 10240 through 14393). The
 * dispatch answers per build line, so each run is split into per-line
 * segments: full coverage of every intermediate line, exact bounds on the
 * first and last.
 */
function runsByLine(history: SymbolHistory, lines: RvaLineInfo[]): Map<number, LineRun[]> {
  const byLine = new Map<number, LineRun[]>();
  const sorted = [...lines].sort((a, b) => a.build - b.build);
  for (const run of history.r) {
    const from = parseVersion(run.from);
    const to = parseVersion(run.to);
    if (!from || !to) continue;
    const spanned = sorted.filter(
      (l) => l.build >= from.build && l.build <= to.build,
    );
    for (const line of spanned) {
      const segFrom = line.build === from.build ? from.ubr : 0;
      const segTo = line.build === to.build ? to.ubr : line.maxUbr;
      const bucket = byLine.get(line.build) ?? [];
      bucket.push({ from: segFrom, to: segTo, run });
      byLine.set(line.build, bucket);
    }
  }
  for (const bucket of byLine.values()) bucket.sort((a, b) => a.from - b.from);
  return byLine;
}

export function generateSymbolRvaPseudocode(
  history: SymbolHistory,
  opts: SymbolRvaOptions,
): string {
  const fnName = symbolRvaFnName(history.n, opts.arch);
  const lines: string[] = [];
  lines.push(`// ${history.n} — RVA across Windows kernel builds (${opts.binary}, ${opts.arch})`);
  lines.push(`// Project Dante — /rva-fn?symbol=${encodeURIComponent(history.n)}`);
  lines.push(
    `// corpus: ${opts.coverage.builds} builds, ${opts.coverage.first} -> ${opts.coverage.last}` +
      ` · index format ${opts.format} · ${history.g}`,
  );
  lines.push("// Semantics: the newest OBSERVED build at or before yours, within the");
  lines.push("// same build line. Unobserved UBRs interpolate; absence windows and");
  lines.push("// unknown builds return DANTE_RVA_UNKNOWN, never a stale RVA.");
  lines.push("//   buildNumber: RtlGetVersion(&vi); vi.dwBuildNumber");
  lines.push("//   ubr: HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\UBR");
  lines.push("//        (0 when the registry does not set it: ubr=0 answers the line floor)");
  lines.push("#define DANTE_RVA_UNKNOWN ((size_t)-1)");
  lines.push("");
  lines.push(`size_t ${fnName}(uint32_t buildNumber, uint32_t ubr) {`);

  const byLine = runsByLine(history, opts.lines);
  const lineNumbers = [...byLine.keys()].sort((a, b) => b - a);

  for (const b of lineNumbers) {
    const runs = byLine.get(b)!;
    const last = runs[runs.length - 1]!;
    const lineMax = opts.lines.find((l) => l.build === b)?.maxUbr ?? last.to;
    lines.push("");

    for (let i = 1; i < runs.length; i++) {
      const prev = runs[i - 1]!;
      const next = runs[i]!;
      if (next.from > prev.to + 1) {
        lines.push(
          `    if (buildNumber == ${b} && ubr > ${prev.to} && ubr < ${next.from}) return DANTE_RVA_UNKNOWN; // absent in this window`,
        );
      }
    }

    if (last.to < lineMax) {
      lines.push(`    if (buildNumber == ${b} && ubr > ${last.to}) return DANTE_RVA_UNKNOWN; // absent through this line's observed end`);
    }

    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i]!;
      lines.push(`    if (buildNumber == ${b} && ubr >= ${r.from}) return ${hex(r.run.rva)};`);
    }

    lines.push(`    if (buildNumber == ${b}) return ${hex(runs[0]!.run.rva)}; // line floor`);
  }

  lines.push("");
  lines.push("    return DANTE_RVA_UNKNOWN; // build not in this corpus");
  lines.push("}");
  return lines.join("\n") + "\n";
}
