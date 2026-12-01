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
- `_KPRCB`: 337 changes, **every one MOVED +128** — the textbook uniform-shift
  fingerprint of a field insertion at the struct's head; exactly the signal a
  researcher wants ("what did this update insert into _KPRCB and where")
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

## Verdict

Sensitivity scales with build distance (2 changes adjacent, 337 wide-gap),
specificity is perfect (zero false positives post-fix, zero RVA noise), and
the changes read as plausible field-level events under hand inspection.
Per the pre-committed decision rule: **diff UI ships in v1**; the ports
(already landed and tested) become live product surface.
