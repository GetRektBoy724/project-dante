import { z } from "zod";

/**
 * One stretch of consecutive builds where a symbol kept the same RVA.
 *
 * Runs key on RVA alone: a section change while the address holds is stored
 * as run-start metadata, not a run boundary (only ~10 symbols in the corpus
 * change section while the RVA is constant).
 */
export const RvaRun = z.object({
  /** First build carrying this RVA, as a full version ("10.0.14393.0"). */
  from: z.string().min(1),
  /** Last build carrying it, inclusive. */
  to: z.string().min(1),
  rva: z.number().int().nonnegative(),
  /**
   * PE section at the run's start — display metadata, not identity. The
   * corpus stores the section index (a number); older artifacts carried
   * names, so both are accepted.
   */
  section: z.union([z.number().int().nonnegative(), z.string().min(1)]),
});
export type RvaRun = z.infer<typeof RvaRun>;

/** A stretch of builds where the symbol exists at all. */
export const PresenceInterval = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});
export type PresenceInterval = z.infer<typeof PresenceInterval>;

/**
 * One symbol's cross-build history.
 *
 * Runs cover PRESENT builds only and never merge across an absence gap: a
 * same-RVA stretch interrupted by absence is two runs. Presence is stored
 * separately so absent builds are exact rather than inherited — the bug the
 * type-timeline state index has (see the defect flag in the plan).
 */
export const SymbolHistory = z.object({
  n: z.string().min(1),
  /** Corpus generation this record was derived from. */
  g: z.string().min(1),
  r: z.array(RvaRun).default([]),
  p: z.array(PresenceInterval).default([]),
});
export type SymbolHistory = z.infer<typeof SymbolHistory>;

/** Name-index row: a symbol's presence span, without the history payload. */
export const NameEntry = z.object({
  firstBuild: z.string().min(1),
  lastBuild: z.string().min(1),
});
export type NameEntry = z.infer<typeof NameEntry>;

/**
 * Stable metrics are published as DERIVED figures with their definitions
 * attached; the single "N stable symbols" claim was retired because every
 * definition measured differently (617 / 607 / 81 / 72 / 0).
 */
export const StableMetrics = z.object({
  /** Same RVA in every build the symbol appears in. */
  rvaConstantWhereverPresent: z.number().int().nonnegative(),
  /** Exactly one present run (section changes notwithstanding). */
  onePresentRun: z.number().int().nonnegative(),
  /** Constant RVA and a single unbroken presence interval. */
  rvaConstantSinglePresenceInterval: z.number().int().nonnegative(),
  /** One present run reaching the newest corpus build. */
  constantFromFirstAppearance: z.number().int().nonnegative(),
  /** Present in every corpus build and constant throughout. */
  presentInAllBuildsAndConstant: z.number().int().nonnegative(),
});
export type StableMetrics = z.infer<typeof StableMetrics>;

export const RvaLineInfo = z.object({
  build: z.number().int().positive(),
  maxUbr: z.number().int().nonnegative(),
});
export type RvaLineInfo = z.infer<typeof RvaLineInfo>;

export const RvaMeta = z.object({
  format: z.number().int().positive(),
  /** Corpus generation: a hash of the build list — stable across no-op runs. */
  generation: z.string().min(1),
  binary: z.string().min(1),
  arch: z.string().min(1),
  builds: z.number().int().nonnegative(),
  symbols: z.number().int().nonnegative(),
  runs: z.number().int().nonnegative(),
  stable: StableMetrics,
  /** Newest observed UBR per build line (emitted C needs line ends). */
  lines: z.array(RvaLineInfo).default([]),
  /** Ascending (build, ubr) labels of every observed corpus build. */
  buildLabels: z.array(z.string().min(1)).default([]),
});
export type RvaMeta = z.infer<typeof RvaMeta>;

/** Bumping this invalidates every published object (key layout or payload). */
export const RVA_INDEX_FORMAT = 1;

/** Number of name-index shards (same scheme as the type index). */
export const NAME_SHARD_COUNT = 16;
