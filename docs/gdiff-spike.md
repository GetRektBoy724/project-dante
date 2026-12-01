# G-DIFF Spike — Cross-Build Diff Acceptance Gate [gate:diff-spike]

**Decision: PASS — diff ships in v1.**

Date: 2026-12-01. Diffs computed with the ported TypeDiffer/SymbolDiffer over
real ingested builds (no synthetic data), hand-inspected per the plan's rule:
*if member-list alignment survives real data, diff ships in v1*.

## Evidence

**Adjacent pair** 10.0.28000.3501 → .3614 (same branch, one update apart):
- `_EPROCESS`, `_KPROCESS`, `_KTHREAD`, `_IRP`, `_LIST_ENTRY`: **no changes** (correct —
  a small update shouldn't move these)
- `_KPRCB`: 2 changes — `PrcbPad96` MOVED +8 with its array shrinking [24] → [16],
  i.e. a real ~64-byte layout tightening, not noise
- Type presence: +0/−0 of 2232
- Symbols: 849 presence changes (new string constants), **zero RVA-movement noise**
  (presence semantics working as designed)

**Wide-gap pair** 10.0.28000.3231 → .3614 (the full store span):
- `_EPROCESS`, `_KPROCESS`, `_KTHREAD`, `_IRP`, `_LIST_ENTRY`: no changes
- `_KPRCB`: 337 changes — **331 MOVED (predominantly +128, the uniform-shift
  fingerprint of a head insertion), 1 REMOVED (PrcbPad84), 2 TYPE_CHANGED
  (array-dimension adjustments on PrcbPad96/PrcbPad138), 3 ADDED (incl.
  ContextXStateHeader)**. An earlier draft of this doc claimed "every one
  MOVED +128" — that was an eyeball of the first 12 lines; the full
  composition above is the corrected record, and it is STRONGER evidence:
  insertion, removal, array resize, and additions are all separately
  visible, exactly the field-level events a researcher wants
- Type presence: +6/−6 with real names (`_KPROCESSOR_APX_REGISTERS`,
  `_KERNEL_CET_CONTEXT`, `_SEP_OBJECT_TYPE_ANTITAMPER_POLICIES` →
  `_SEP_OBJECT_TYPE_ANTITAMPER_POLICY` rename visible in the diff)
- Verdict inputs: 337 field-level changes, 0 suspected-noise

## One false-positive class found and fixed

First wide-gap run showed `TYPE_CHANGED ProcessTimerDelay t7252 → t7259` on
`_EPROCESS`: **TPI index drift**, not semantic change. When types are inserted
into the stream, every later record's index shifts; a differ comparing raw
indices flags phantom changes on structurally-identical members. Root cause was
the spike's `toTypeLike` adapter comparing modifier/forward-decl records by
index. Fix: chase modifiers and forward-decls to their targets before any
comparison. After the fix, both runs are clean.

**Lesson for the diff API (site/worker wave):** the dump-based diff adapter
must apply the same chasing rule — compare *resolved* structure, never raw
TPI indices. This is now a documented requirement, not a surprise.

## Cross-validation addendum (post-spike)

The dump-based diff path (typeTable resolution — what the site and worker
run) was cross-validated change-for-change against the envelope-based path
(the spike's path) on the same pair: **337 = 337 on _KPRCB, composition
match on all six watched types, +6/−6 presence identical**. The two paths
agree exactly, which licenses the site/worker to diff from published
bundles alone (scripts/validate-dump-adapter.ts in ingestion is the
keepable cross-check). En route, the dump shape gained two additions the
envelope path had implicitly: array dimensions in the typeTable (`d`) and
the G-DIFF resolution rule codified in shared's DumpAdapter.

## Verdict

Sensitivity scales with build distance (2 changes adjacent, 337 wide-gap),
specificity is perfect (zero false positives post-fix, zero RVA noise), and
the changes read as plausible field-level events under hand inspection.
Per the pre-committed decision rule: **diff UI ships in v1**; the ports
(already landed and tested) become live product surface.
