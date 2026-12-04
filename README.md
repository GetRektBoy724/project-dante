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
- **RVA dispatch**: `/rva-fn?symbol=…` emits a version-stable C lookup
  function for any export — answers carry their provenance
  (`observed` / `interpolated` / refused with a reason), and absence is
  `-1`, never `0` (RVA 0 is a real address).
- **Diffs & timelines**: cross-build structure diffs, per-field offset
  histories, and generated build-aware pseudocode.

## The corpus

**1,103 builds of `ntoskrnl.exe` x64**, spanning 13 release lines — Windows 10
1507 (build 10240) through Windows 11 25H2 (build 28000):

| line | builds | | line | builds |
|---|---|---|---|---|
| 10240 (1507) | 119 | | 17763 (1809) | 148 |
| 10586 (1511) | 22 | | 18362 (1903) | 63 |
| 14393 (1607) | 174 | | 19041 (2004) | 138 |
| 15063 (1703) | 78 | | 22000 (21H2) | 57 |
| 16299 (1709) | 67 | | 22621 (22H2) | 86 |
| 17134 (1803) | 68 | | 26100 (24H2) | 65 |
| | | | 28000 (25H2) | 18 |

Each build carries ~2,230 types and ~52,000 public symbols. 43 further builds
are known but **not** available: the symbol server returns 404 for them, and
they are recorded as unavailable rather than retried as failures.

## Using it

- **Website** — <https://project-dante-site.pages.dev> — browse builds, read
  rendered C for any type, search symbols, diff builds, and walk a type's
  offset history.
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

# the whole history of one nested field, as compilable C
curl "https://project-dante-api.dante-worker.workers.dev/timeline\
?type=_EPROCESS&fields=Pcb.DirectoryTableBase\
&from=10.0.10240.16384&to=10.0.28000.3614"
# give me a function that returns this symbol's RVA on any Windows build
curl "https://project-dante-api.dante-worker.workers.dev/rva-fn?symbol=PsActiveProcessHead"
```

| endpoint | purpose |
|---|---|
| `GET /builds` | corpus index (every published build) |
| `GET /dump?version=` | one build's full document |
| `GET /builds/:v/types` | type summaries for a build |
| `GET /builds/:v/types/:name` | one type: fields resolved, rendered C |
| `GET /types/:name/builds` | which builds carry a type |
| `GET /symbols?q=&build=` | symbol search |
| `GET /symbols/diff?from=&to=` | symbol presence diff |
| `GET /diff?from=&to=&…` | whitelisted type/field diff |
| `POST /diff` | same, JSON body for large whitelists |
| `GET /timeline?type=&fields=&…` | per-field offset history |

A Postman collection exercising the whole contract — 32 requests, 176
assertions — lives in
[`postman/project-dante.postman_collection.json`](postman/project-dante.postman_collection.json)
(regenerate with `python3 postman/generate.py`); CI runs it against every
deployment.

## Architecture

```
winbindex / known-builds registry      (build discovery)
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
        ├──► data/store/        brotli'd dumps, committed  (source of truth)
        ├──► data/timelines/    per-type change points, committed
        │
        ▼
push-corpus.ts  →  Cloudflare KV  (build index)
                  Cloudflare R2  (dumps, type index, timeline shards)
                        │
                        ▼
                  Worker API  ←──  static site (Cloudflare Pages)
```

- `shared/` — the type model, zod dump-format contract (the seam), the
  renderer, and the diff/timeline engines. TypeScript.
- `ingestion/` — discovery adapters, the symsrv downloader, the Rust thin CLI,
  vergilize, invariants, storage writer. Rust + TypeScript.
- `worker/` — read-only Cloudflare Worker API over KV and R2.
- `site/` — static SPA on Cloudflare Pages; reads the corpus from the API.
- `java/` — **git submodule**, the Vergilius reference implementation pinned
  upstream. Semantics-of-record and its tests are a standing gate. Not ours,
  not licensed by us — see [NOTICE](NOTICE).
- `scripts/java-fixture-exporter/` — the one-way fixture exporter (run
  manually; its output is committed).

**Git is the source of truth, R2 is the serving mirror, KV is the hot index.**
The mirror is delta-only, tracked in `data/store/r2-mirror.json`, so a run with
no new builds performs zero R2 write operations. Everything the API serves
passes through Cloudflare's edge cache; only response bodies are cached, since
the CORS grant depends on the request's `Origin`.

## Automation

`.github/workflows/ci.yml`:

- **every push** — typecheck ×4, unit and gate tests, Rust tests + clippy, the
  reference tree's tests, schema drift check.
- **weekly (Mon 03:00 UTC) and on demand** — discovery → download → decode →
  validate → publish → rebuild the timeline index → mirror to KV/R2 → deploy
  the worker → run the API contract against the deployment → deploy the site.
- **every 6 hours** — `monitor.yml` probes production: the corpus did not
  shrink, the index is not stale, a whole build still parses from R2, the
  timeline and diff routes answer, and the site's HTML and bundle both load.
  A failure emails the repo owner; it is the only alarm that the weekly
  pipeline stopped.

The pipeline is alarm-driven: an unknown leaf, a record count outside its
band, a failed invariant, or any rendered artifact refuses the build rather
than publishing it. A build the symbol server does not host is recorded as
*unavailable* and does not fail the run.

## Status

Deployed and self-updating at **$0/month** on Cloudflare's free tier.

Deliberate exclusions, documented rather than forgotten: non-`ntoskrnl`
binaries (the schema's `binary` dimension exists), x86/ARM64 (same for `arch`),
and the v2 in-browser PDB parser (behind the dump-format seam; today's
crate-record corpus becomes its fixtures).

## License

MIT for this project's code — see [LICENSE](LICENSE). The vendored reference
tree and captured comparison data are **not** covered by it; see
[NOTICE](NOTICE). Clone with `--recurse-submodules` to populate `java/`.
