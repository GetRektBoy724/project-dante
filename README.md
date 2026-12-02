# Project Dante

*In the Divine Comedy, Dante descends through the underworld guided by the poet
Vergilius. This project descends through the Windows kernel the same way —
guided by the Vergilius Project, whose reference implementation, golden corpus,
and hard-won semantics light the path — while automation goes where the
original never could: every build, every update, types and symbols alike.*

Project Dante is a self-updating index of Windows kernel type layouts and
public symbols:

- **Types**: structures, unions, and enumerations (EPROCESS, KPCR, ...) parsed
  from kernel PDBs, with per-build provenance (PDB GUID + age, file version).
- **Symbols**: public functions and globals with RVA + section.
- **Diffs & timelines**: cross-build structure diffs and per-field offset
  histories with generated build-aware pseudocode.

## Using it

- **Website** — <https://project-dante-site.pages.dev> — browse builds, read
  rendered C for any type, search symbols, and diff builds in the browser.
- **API** — <https://project-dante-api.dante-worker.workers.dev> — the same
  corpus as JSON. Read-only, no key.

Both are free and need no account. The full guide — site walkthrough, every
endpoint with request/response examples, field-path syntax, and recipes for
hardcoding an offset — is **[docs/usage.md](docs/usage.md)** (also rendered in
the site under *docs*).

Quick taste:

```bash
# which builds carry _EPROCESS?
curl https://project-dante-api.dante-worker.workers.dev/types/_EPROCESS/builds

# did these offsets move between two builds?
curl "https://project-dante-api.dante-worker.workers.dev/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&fields=_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"
```

A Postman collection exercising the whole API contract lives in
[`postman/project-dante.postman_collection.json`](postman/project-dante.postman_collection.json)
(regenerate with `python3 postman/generate.py`); CI runs it against every
deployment.

## Architecture

```
winbindex / known-builds registry      (build discovery, pluggable adapters)
        │
        ▼
msdl.microsoft.com  ← symsrv adapter (isolated in one module)
   ntoskrnl.exe → PE debug dir → PDB GUID+age → ntoskrnl.pdb
        │
        ▼
thin Rust CLI (pdb crate): full TPI + publics → record JSON
        │
        ▼
TypeScript semantics: vergilize → native tree → flatten (rendering pass)
   → renderer / diff / timeline / zod-validated dumps
        │
        ▼
append-only brotli'd dumps → R2 (Worker) + GitHub Pages (site)
```

- `shared/` — the type model, zod dump-format contract (the seam), the
  renderer, and the diff/timeline engines. TypeScript.
- `ingestion/` — discovery adapters, the symsrv downloader, the Rust thin CLI,
  vergilize, invariants, storage writer. Rust + TypeScript.
- `site/` — static demo (GitHub Pages).
- `worker/` — thin read-only Cloudflare Worker API.
- `java/` — the vendored Vergilius reference implementation: golden-fixture
  exporter and semantics-of-record. Untouched; its tests must keep passing.

## Status

**v1 complete** — `docs/v1-dod.md` records the Definition-of-Done audit:
gates G1–G5 + G-DIFF all green and standing in CI; the ingestion pipeline
runs on schedule (cron weekly + manual dispatch) with per-build alarms
(unknown-leaf, record-count band, invariants, append-only store guards);
the site (type browser + client-side diff, browser-verified) and the
read-only Worker API (8 contract tests) are code-complete. Deployment
residuals are operator decisions: the repo-public flip (Pages + unlimited
Actions minutes) and Cloudflare account wiring (KV/R2 for the Worker).

Remaining v1 exclusions (documented, not forgotten): non-ntoskrnl binaries
(the schema dimension exists), x86/ARM64, the v2 in-browser PDB parser
(behind the dump-format seam — v1's crate-record corpus becomes its
fixtures).

Infra budget: $0/month.
