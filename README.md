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

**Ten binary/arch namespaces** — the kernel on two architectures and four
drivers on both arches (x64 complete, ci.dll backfilling) — each tracking
its own file-version timeline (a build of the OS does not rebuild every
binary; winbindex's inheritance maps each OS build to the file actually
shipping in it). Build counts grow with every CI run.

| namespace | builds | what it carries |
|---|---|---|
| `ntoskrnl.exe` x64 | 1,126 | ~2,000–2,200 types and ~52,000 public symbols per build, 13 release lines (1507 → 26H1) |
| `ntoskrnl.exe` arm64 | 648 | 16299 → 28000, 9 release lines; types and symbols like x64 |
| `win32k.sys` x64 | 258 | TH1/TH2-era PDBs: ~320 types, ~2,700 symbols; newer builds are symbols-only (~6,800) |
| `win32k.sys` arm64 | growing | 1809-era PDBs carry full type streams (~360 types, ~5,400 symbols); backfilling in CI |
| `fltmgr.sys` x64 | 85 | ~280 types, ~1,700 symbols (growing) |
| `fltmgr.sys` arm64 | growing | ~280 types, ~1,700 symbols (growing) |
| `netio.sys` x64 | 163 | symbols-only (~2,000) — its PDBs carry no type stream (growing) |
| `netio.sys` arm64 | growing | symbols-only (~2,400) (growing) |
| `ci.dll` x64 | growing | Code Integrity — symbols-only (~1,100–2,800/build): its PDBs carry no type stream either |
| `ci.dll` arm64 | growing | symbols-only, like x64 |

43 further kernel builds are known but **not** available: the symbol server
returns 404 for them, and they are recorded as unavailable rather than
retried as failures. The non-kernel binaries backfill automatically in CI
(~10 files per run); their counts grow over time.

Builds are identified by **file version** — the binary's own PE version —
not the Windows version your OS reports. On enablement releases (25H2,
26H2) the OS version says 26200/26300 while every system binary —
including ntoskrnl — is still on the 26100.x base line: a 26H2 device at
"26300.9974" runs kernel file `10.0.26100.9974`, which is exactly what
the corpus indexes. When hardcoding from kernel-mode code, key the
version dispatch on the running kernel image's version, not
`RtlGetVersion` (which reports the enablement line).

Every route takes `?binary=` (default `ntoskrnl.exe`) and `?arch=`
(default `x64`): buildnumber spaces are per-binary, and a version string
that exists in two binaries resolves to the kernel unless you say
otherwise. The kernel's arch namespaces are independent — the same version
string exists in both x64 and arm64, and `arch=` picks which one answers
(a tie resolves to x64 unless you say otherwise).

## Using it

- **Website** — <https://project-dante.com> — browse builds, read
  rendered C for any type, search symbols, diff builds, walk a type's
  offset history, and parse a PDB of your own in the browser at
  `/inspect` (the file never leaves your machine).
- **API** — <https://api.project-dante.com> — the same
  corpus as JSON. Read-only, no key.

Both are free and need no account. The full guide — site walkthrough, every
endpoint with request/response examples, field-path syntax, and recipes for
hardcoding an offset — is **[docs/usage.md](docs/usage.md)** (also rendered in
the site under *docs*).

Quick taste:

```bash
# which builds carry _EPROCESS?
curl https://api.project-dante.com/types/_EPROCESS/builds

# did these offsets move between two builds?
curl "https://api.project-dante.com/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&fields=_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"

# the whole history of one nested field, as compilable C
curl "https://api.project-dante.com/timeline\
?type=_EPROCESS&fields=Pcb.DirectoryTableBase\
&from=10.0.10240.16384&to=10.0.28000.3614"
# give me a function that returns this symbol's RVA on any Windows build
curl "https://api.project-dante.com/rva-fn?symbol=PsActiveProcessHead"

# the same symbol in another binary's own index
curl "https://api.project-dante.com/rva-fn?symbol=NtGdiGetDhpdev&binary=win32k.sys"
```

| endpoint | purpose |
|---|---|
| `GET /builds` | corpus index (every published build, all binaries) |
| `GET /dump?version=&binary=` | one build's full document (brotli bytes) |
| `GET /builds/:v/types` | type summaries for a build (`?binary=`) |
| `GET /builds/:v/types/:name` | one type: fields resolved, rendered C (`?binary=`) |
| `GET /builds/:v/downloads` | msdl download links for the build's PE + PDB (`?binary=&arch=`) |
| `GET /types/:name/builds` | which builds (and binaries) carry a type |
| `GET /symbols?q=&build=` | symbol search (`?binary=`) |
| `GET /symbols/diff?from=&to=` | symbol presence diff (`?binary=`) |
| `GET /diff?from=&to=&…` | whitelisted type/field diff (`?binary=`) |
| `POST /diff` | same, JSON body for large whitelists |
| `GET /timeline?type=&fields=&…` | per-field offset history (`&binary=`) |
| `GET /rva-fn?symbol=` | version-dispatch C for a symbol's RVA (`?binary=`) |
| `GET /rva-fn?names=a,b,…` | bulk emission (≤32; POST for the same) |
| `GET /pdb?name=&guid=&age=` | stream one PDB through from Microsoft's symbol server |

`GET /dump` streams the stored brotli bytes as the response body — the
platform strips `Content-Encoding` on Worker responses, so consumers that
want JSON decode brotli themselves (browsers do it natively when the header
survives; the site bundles a decoder for when it doesn't).

A Postman collection exercising the whole contract — 35 requests, each with
its own assertions plus checks that run on every response — lives in
[`postman/project-dante.postman_collection.json`](postman/project-dante.postman_collection.json)
(regenerate with `python3 postman/generate.py`); CI runs it against every
deployment.

## Architecture

```
winbindex / known-builds registry      (kernel build discovery)
winbindex per-binary resolution        (driver file discovery + inheritance)
        │
        ▼
msdl.microsoft.com  ← symsrv adapter (isolated in one module)
   PE debug dir → PDB GUID+age → .pdb   (ntoskrnl.exe, win32k.sys,
                                          fltmgr.sys, netio.sys)
        │
        ▼
thin Rust CLI (pdb crate): full TPI + publics → record JSON
        │
        ▼
TypeScript semantics: vergilize → native tree → flatten (rendering pass)
   → renderer / diff / timeline / zod-validated dumps
        │
        ├──► data/store/        brotli'd dumps, committed  (source of truth)
        ├──► data/timelines/    per-type change points, per binary, committed
        │
        ▼
push-corpus.ts  →  Cloudflare KV  (build index)
                  Cloudflare R2  (brotli bundles, type index, timeline
                                   shards, RVA index — all delta-only)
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

- **every push** — typecheck ×4, unit and gate tests (G1 synthetic goldens,
  G3 real-PDB tree goldens, G5 renderer goldens, G6 Vergilius parity (loss-protection: Dante annotations stripped before the compare),
  G7 timeline/store consistency — enrichment of the build index must not
  corrupt the timelines built from the earlier corpus), the WASM decoder
  gates (the browser decoder must match the native CLI and the published
  corpus build for build), Rust tests + clippy, the reference tree's tests,
  schema drift check.
- **weekly (Mon 03:00 UTC) and on demand** — discovery → download → decode →
  validate → publish → rebuild the timeline index → mirror to KV/R2 → deploy
  the worker → run the API contract against the deployment → deploy the site.
- **every 6 hours** — `monitor.yml` probes production: the corpus did not
  shrink, the index is not stale, a whole build still parses from R2, the
  timeline and diff routes answer, the site's HTML and bundle both load, and
  a real browser walks the site's main journeys, including a PDB parsed on
  `/inspect`.
  A failure emails the repo owner; it is the only alarm that the weekly
  pipeline stopped.

The pipeline is alarm-driven: an unknown leaf, a record count outside its
band, a failed invariant, or any rendered artifact refuses the build rather
than publishing it. A build the symbol server does not host is recorded as
*unavailable* and does not fail the run.

## Status

Deployed and self-updating at **$0/month** on Cloudflare's free tier.

Deliberate exclusions, documented rather than forgotten: x86 (the schema's
`arch` dimension exists and arm64 is live; the in-browser decoder also refuses
x86 files), and more binaries (the corpus spans ntoskrnl, win32k, fltmgr,
netio and ci.dll; the pipeline takes any winbindex-listed binary).

## License

MIT for this project's code — see [LICENSE](LICENSE). The vendored reference
tree and captured comparison data are **not** covered by it; see
[NOTICE](NOTICE). Clone with `--recurse-submodules` to populate `java/`.
