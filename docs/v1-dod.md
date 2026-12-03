# Definition of Done — v1

Verified 2026-12-01. Evidence per criterion; unchecked items are honest
residuals with their owners.

## 1. Gates G1–G5 + G-DIFF merged, PR-labeled, in order — ✅

| Gate | Commit | Evidence |
|---|---|---|
| G1 synthetic goldens | `49e1d23` | 22 tests: every corpus case round-trips rows exactly through vergilize+flatten |
| G2 real-PDB smoke | `b232c63` | LIVE: 12,533/12,533 records in band, 0 unknown, all invariants clean, 3 famous-type spot checks |
| G3 tree goldens | `b7b1b0c` | 10 hand-verified structs differentially checked against dante-oracle (crate-direct); 11 offline tests |
| G4 invariants | embedded in G2 + standing CI | checkInvariants in the pipeline and smoke (0 violations on real data) |
| G5 renderer goldens | `7a80de4` | 21 byte-identical + 4 regenerated per PDB ground truth; 25 tests |
| G-DIFF spike | `e3c9992` | PASS recorded in docs/gdiff-spike.md; composition corrected + cross-validated (337=337) |

All gates live in CI as standing tests (`.github/workflows/ci.yml`).

## 2. Cron CI runs end-to-end ≥2 consecutive green scheduled runs — ⚠️ PARTIAL

The pipeline job exists (`b0842e5`+): scheduled weekly, dispatch with limit;
ingest.ts embeds the standing alarms; new corpus committed back by
`github-actions[bot]`; PDB cache persists. **But no *scheduled* run has fired
yet** (weekly cron; the workflow landed today) and the repo is private, so
the 60-day-inactivity deactivation rule applies until it goes public.
Manual dispatch ingest has run green repeatedly (3+1 builds locally, and the
CI ingest job is green on push). **Residual: verify the first scheduled run
fires; flip public before relying on cron.**

## 3. ≥3 builds ingested; storage frozen post-spike; registry non-empty — ✅

4 builds in the store (10.0.28000.3614/.3501/.3365/.3231), brotli bundles
with canonical-dedup + typeTable at revision 1. Spike measured
(docs/storage-spike.md): ~0.9MB brotli/build → ~0.82GB projected for ~900
builds — fits Pages 1GB and R2 10GB free tier. Registry: 1,146 builds
discovered from winbindex, append-only, committed.

## 4. Renderer goldens: 8 unchanged + 4 regenerated with provenance — ✅

The Java corpus exports 21 cases per layer; G5 asserts 21 byte-identical +
the 4 YAML-inference cases (issue27, union01, union02, nest01) regenerated
with structural assertions (real union arms, true bitfield widths, no
fabricated structs). Provenance on every real-PDB golden (build, GUID, type
index, source).

## 5. Site renders the latest build; diff page shipped (G-DIFF passed) — ✅ (locally verified; deployment pending public flip)

All four views verified in a real browser (Playwright): builds table,
searchable type list (2,232 canonical types), type detail (rendered C +
fields — the canonical-dedup bug was found and fixed through this
verification), and the diff view reproducing the G-DIFF spike evidence
exactly (adjacent pair: PrcbPad96 MOVED +8, [24]→[16]). Site builds in CI.
**Deployment: GitHub Pages requires the repo public (or paid) — flip when
ready.**

## 6. Worker: CORS allowlist, KV index, R2 reads — ✅ code-complete, tested; ⚠️ not deployed

8 contract tests (routing, CORS allow/deny, cache policies, ProblemDetail,
405-on-write, read-only KV guard). wrangler.toml wired (KV/R2/assets).
**Residual: deployment needs Cloudflare account setup (KV namespace, R2
bucket, JSON-variant mirror push) — a you-task, not a code-task.** v1 note:
R2 serves the JSON variant (Workers lack native brotli decompression);
brotli stays the storage format.

## 7. Java reference tree byte-untouched, origin recorded, 113 tests pass — ✅

`java/` is a submodule pinned at `813f33d` (see NOTICE). The reference tree
carries no license of its own, so it is referenced rather than redistributed.
The one-time FixtureExporterTest lives in `scripts/java-fixture-exporter/`
(outside the submodule; run manually, output committed). CI runs the vendor
suite green on every push.

## 8. Infrastructure $0/month — ✅ (as designed)

Private dev within free private-repo Actions minutes; public flip activates
unlimited minutes for the cron + backfill. Pages/R2/Workers/KV all within
free tiers (projected 0.82GB storage, request volume far under 100k/day).
The only cash item is the optional ~$10/yr domain.

## 9. Cut list documented as v1 exclusions — ✅ (docs/api contract preserved in-repo)

v1 exclusions: non-ntoskrnl binaries (the schema's `binary` dimension lands
now — a field, not a future migration), x86/ARM64, IPI/procedure deep
semantics, per-type canonical hashing, content-addressed storage, the
in-browser PDB parser demo (v2, behind the dump-format seam with the
crate-record corpus as fixtures), rate limiting/OpenAPI. Documented in
README, plan, and schema comments.

## Final tally

**121 TS tests + 5 cargo tests + 113 Java vendor tests, CI green on 4 jobs
(tests/site/worker, rust, java, ingest).** Honest residuals: first
*scheduled* cron run pending; Pages + Worker deployment blocked on the
public flip and Cloudflare account wiring (both are operator decisions, not
code); the release-history ingestion backfill (the other ~1,140 builds) is a
knob — run the dispatch with a big limit whenever you want the full corpus.
