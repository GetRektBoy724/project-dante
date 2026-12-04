import type { PresenceInterval, RvaRun, SymbolHistory } from "./schema/rva-index.js";
import { compareVersions, parseVersion } from "./version.js";

/**
 * Online accumulator for one symbol's cross-build history.
 *
 * The corpus is walked once in version order; per symbol we only need the
 * open run (value + start index) and the closed present runs. Absence needs
 * no stored run: presence is derived from present-run adjacency, and a gap
 * between adjacent present runs is exactly an absence — which is how
 * "runs never merge across an absence gap" is guaranteed structurally.
 *
 * Closed runs are a flat number array — [start, end, rva, section, ...] in
 * build-index space — because the full corpus is ~21M runs and per-run
 * objects would not fit in a JS heap. `section` is an interned id.
 */
export interface RunAccumulator {
  /** Current run's RVA; -1 while the symbol is absent. */
  rva: number;
  /** Current run's interned section id; -1 while absent. */
  section: number;
  /** Build index where the current run began, -1 before any observation. */
  start: number;
  /** Closed PRESENT runs, flat [start, end, rva, section] quads. */
  runs: number[];
  /** Last build index this symbol was observed or marked absent at. */
  touched: number;
}

export function newAccumulator(): RunAccumulator {
  return { rva: -1, section: -1, start: -1, runs: [], touched: -1 };
}

/**
 * Records the symbol at build index `bi`. Runs key on RVA alone: a section
 * change while the address holds extends the run and the run keeps the
 * section it started with. A value change (including absence → presence)
 * closes the previous present run at `bi - 1`. `section` is an interned id.
 */
export function observe(st: RunAccumulator, bi: number, rva: number, section: number): void {
  if (st.rva === rva) {
    st.touched = bi;
    return;
  }
  if (st.rva >= 0 && st.start >= 0) st.runs.push(st.start, bi - 1, st.rva, st.section);
  st.rva = rva;
  st.section = section;
  st.start = bi;
  st.touched = bi;
}

/**
 * Marks the symbol absent at build index `bi`. Idempotent while absent: an
 * absence run stays open (its start is never advanced past the first absent
 * build), so presence derivation sees one gap regardless of its length.
 */
export function markAbsent(st: RunAccumulator, bi: number): void {
  if (st.rva < 0) {
    if (st.start < 0) st.start = bi;
    st.touched = bi;
    return;
  }
  st.runs.push(st.start, bi - 1, st.rva, st.section);
  st.rva = -1;
  st.section = -1;
  st.start = bi;
  st.touched = bi;
}

/** Closes the open run at the corpus end. Call once after the last build. */
export function seal(st: RunAccumulator, lastIndex: number): void {
  if (st.rva >= 0 && st.start >= 0) st.runs.push(st.start, lastIndex, st.rva, st.section);
  st.rva = -1;
  st.section = -1;
  st.start = -1;
}

/**
 * Serializes an accumulator into the stored history shape, mapping build
 * indices back to version labels. Presence intervals merge adjacent present
 * runs (an RVA change between consecutive builds does not break presence)
 * but never span a gap.
 */
export function toHistory(
  st: RunAccumulator,
  builds: string[],
  sectionNames: Array<string | number>,
  name: string,
  generation: string,
): SymbolHistory {
  const runs: RvaRun[] = [];
  const presence: PresenceInterval[] = [];
  let prevEnd = -2;
  for (let q = 0; q < st.runs.length; q += 4) {
    const start = st.runs[q]!;
    const end = st.runs[q + 1]!;
    const rva = st.runs[q + 2]!;
    const section = st.runs[q + 3]!;
    runs.push({ from: builds[start]!, to: builds[end]!, rva, section: sectionNames[section]! });
    if (presence.length > 0 && prevEnd + 1 === start) {
      presence[presence.length - 1]!.to = builds[end]!;
    } else {
      presence.push({ from: builds[start]!, to: builds[end]! });
    }
    prevEnd = end;
  }
  return { n: name, g: generation, r: runs, p: presence };
}

/**
 * Object key for a symbol: the first 16 bytes of SHA-256 over the name,
 * lowercase hex. Wider than the 31-hash used for sharding on purpose —
 * 78,873 names in a 32-bit space would collide.
 */
export function symbolKeyFromDigest(digest: Uint8Array): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += digest[i]!.toString(16).padStart(2, "0");
  return out;
}

export interface RvaLookup {
  rva: number | null;
  /** The exact (build, ubr) is an observed corpus build carrying the symbol. */
  observed?: boolean;
  /** The UBR is unobserved; the answer comes from bounding observed builds. */
  interpolated?: boolean;
  /** The observed build the answer was resolved from. */
  resolvedFrom?: string;
  /** The exact build is observed and the symbol is not in it. */
  absent?: boolean;
  detail?: string;
}

function runAt(history: SymbolHistory, label: string): RvaRun | null {
  for (const r of history.r) {
    if (compareVersions(r.from, label) <= 0 && compareVersions(label, r.to) <= 0) return r;
  }
  return null;
}

/**
 * The honest lookup the generated C cannot make: every answer carries its
 * provenance. Observed builds answer exactly; unobserved UBRs interpolate
 * from bounding observed builds only when those bounds AGREE — a change in
 * presence or RVA between them is reported, not guessed.
 *
 * ubr=0 answers the line's earliest observed build (callers with only a
 * build number pass 0; older builds do not always set the registry value).
 */
export function resolveRvaLookup(
  history: SymbolHistory,
  buildLabels: string[],
  build: number,
  ubr: number,
): RvaLookup {
  const line = buildLabels
    .map((label) => ({ label, v: parseVersion(label)! }))
    .filter((b) => b.v != null && b.v.build === build)
    .sort((a, b) => a.v.ubr - b.v.ubr);
  if (line.length === 0) {
    return { rva: null, detail: `build ${build} is outside the observed corpus` };
  }

  const exact = line.find((b) => b.v.ubr === ubr);
  if (exact) {
    const run = runAt(history, exact.label);
    if (run) return { rva: run.rva, observed: true, resolvedFrom: exact.label };
    return { rva: null, absent: true, detail: `absent in ${exact.label}` };
  }

  const prev = [...line].reverse().find((b) => b.v.ubr <= ubr) ?? null;
  const next = line.find((b) => b.v.ubr > ubr) ?? null;

  if (!prev) {
    const floor = line[0]!;
    const run = runAt(history, floor.label);
    if (run) {
      return {
        rva: run.rva,
        interpolated: true,
        resolvedFrom: floor.label,
        detail: "ubr below the line's earliest observed build",
      };
    }
    return { rva: null, absent: true, detail: `absent from the line's earliest observed build ${floor.label}` };
  }

  const prevRun = runAt(history, prev.label);
  if (!next) {
    if (prevRun) {
      return { rva: prevRun.rva, interpolated: true, resolvedFrom: prev.label };
    }
    return { rva: null, absent: true, detail: `absent at ${prev.label}, the line's newest observed build` };
  }

  const nextRun = runAt(history, next.label);
  if (prevRun && nextRun) {
    if (prevRun.rva === nextRun.rva) {
      return { rva: prevRun.rva, interpolated: true, resolvedFrom: prev.label };
    }
    return {
      rva: null,
      detail: `rva changes between ${prev.label} (0x${prevRun.rva.toString(16)}) and ${next.label} (0x${nextRun.rva.toString(16)})`,
    };
  }
  if (prevRun || nextRun) {
    return { rva: null, detail: `presence changes between ${prev.label} and ${next.label}` };
  }
  return { rva: null, absent: true, detail: `absent at both bounding observed builds (${prev.label}, ${next.label})` };
}
