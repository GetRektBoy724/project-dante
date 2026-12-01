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

Pre-v1, following the plan in `docs/plan.md`. Gates G1–G5 + G-DIFF gate all
merges; standing CI alarms guard every ingestion run.

Infra budget: $0/month.
