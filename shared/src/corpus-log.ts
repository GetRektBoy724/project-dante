/**
 * Corpus event log — what happened to the corpus itself, derived from the
 * git history of data/store/index.json (the index is committed after every
 * ingest run, so its history IS the corpus's change history; the index
 * itself records no dates).
 *
 * The log answers "what changed in the corpus and when": builds first seen,
 * builds quarantined (the misattributed exclusion), renderer re-derives,
 * and the rare index repair that drops a build. It is DERIVED data — the
 * builder (ingestion/scripts/build-corpus-log.ts) regenerates it from git,
 * so no ingest script has to remember to append to it.
 */

export type CorpusEventKind =
  /** the initial corpus commit: one event per namespace, count = builds */
  | "baseline_import"
  /** one event per build first seen in the index */
  | "build_added"
  /** a build dropped from the index (index-merge repair; the store is append-only, so this should not happen) */
  | "build_removed"
  /** the build was flagged misattributed and excluded from lists/timelines */
  | "build_quarantined"
  /** the misattributed flag was cleared */
  | "build_reinstated"
  /** buildHash churn on unchanged provenance (a renderer re-derive), aggregated per namespace */
  | "builds_republished";

export interface CorpusEvent {
  /** committer date (ISO 8601) of the git commit that introduced the change */
  at: string;
  /** short hash of that commit */
  commit: string;
  kind: CorpusEventKind;
  binary: string;
  arch: string;
  /** per-build events; aggregate events (baseline_import, builds_republished) omit it */
  buildnumber?: string;
  /** aggregate events: how many builds the event covers */
  count?: number;
  /** quarantine: why the build was flagged */
  reason?: string;
  /** quarantine: the true architecture of the shared PDB */
  pdbTrueArch?: string;
}

export interface PairChanges {
  /** the build immediately before `build` in the namespace's version order */
  from: string;
  /** number of types whose timeline marks `build` as a change point */
  count: number;
}

export interface CorpusLog {
  format: 1;
  /** short hash of the last index.json revision folded into `events` */
  cursor: string;
  events: CorpusEvent[];
  /** binary/arch -> buildnumber -> layout-change summary (typed namespaces only; a missing build means no measured changes) */
  changes: Record<string, Record<string, PairChanges>>;
}
