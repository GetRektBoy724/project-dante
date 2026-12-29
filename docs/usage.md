# Project Dante — user guide

Project Dante is a self-updating index of Windows kernel type layouts and
public symbols. Every published build is decoded from its public PDB, so the
structures are what the compiler actually emitted — not a reconstruction.

Two surfaces sit on the same corpus:

- **The website** — browse types, read rendered C, and diff builds in the
  browser.
- **The API** — the same data as JSON, for scripts and tooling.

Both are read-only, need no account or API key, and are free to use.

---

## 1. What is in the corpus

Each published build carries:

- **Types** — structures, unions and enumerations, with every member's offset,
  bit width, and declared type.
- **Symbols** — public functions and data with their RVA and section.
- **Provenance** — the file version, architecture, PDB GUID and PDB age, plus a
  content hash identifying the build's decoded data.

Builds are identified by their full version string, for example
`10.0.28000.3614`. Use `GET /builds` (or the site's build list) to discover
what is published; the list is newest-first.

The corpus spans **ten binary/arch namespaces**: the kernel (`ntoskrnl.exe`)
on x64 (~1,126 builds) and arm64 (~648 builds, 16299 → 26H1), plus
`win32k.sys`, `fltmgr.sys`, `netio.sys`, and `ci.dll` — on x64 with their
own file-version timelines, and on arm64 backfilling in CI (ci.dll is
symbols-only: its PDBs carry no type stream, like netio's). Every route
takes `binary=` (default `ntoskrnl.exe`) and `arch=` (default `x64`). A
driver's file version is its own build number, **not** an OS build — win32k
`10.0.26100.2033` is a specific win32k file, not the OS build 26100.2033.
When a version string happens to exist in two binaries, the kernel wins
unless `binary=` says otherwise; when the same kernel version exists in both
architectures, `arch=` picks the namespace (a tie resolves to x64 unless you
say otherwise).

**Every buildnumber in the corpus is a file version, not the Windows version
your OS reports.** On enablement releases (25H2, 26H2) the OS reports its own
build line (e.g. 26300.9974) while every system binary — including ntoskrnl —
is still on the 26100.x base line (kernel file `10.0.26100.9974`). To look up
the build your machine actually runs, read the kernel image's version
resource, not `RtlGetVersion`: the versions coincide on base lines (24H2,
26H1) but diverge on every enablement line. The generated C in
[rva-fn](#rva-fn) and timelines follows the same rule and documents it in its
header.

### Translating between file versions and Windows versions {#file-versions}

Windows version lines come in two kinds. A **base line** is a new kernel
generation — its files carry the line's own build number (26100 = 24H2,
28000 = 26H1). An **enablement line** is a marketing version delivered as a
small package that flips the OS-reported build number (26200 = 25H2,
26300 = 26H2) while every system file stays on the base line's versioning.
The UBR is shared: the enablement package does not change it, and
cumulative updates bump the base and all its enablement lines together.

| file line | kernel file version | devices can report | Windows versions |
|---|---|---|---|
| 26100 | `10.0.26100.9974` | 26100.9974 / 26200.9974 / 26300.9974 | 24H2 · 25H2 · 26H2 |
| 22621 | `10.0.22621.x` | 22621.x / 22631.x | 22H2 · 23H2 |
| 19041 | `10.0.19041.x` | 19041–19045.x | 2004 · 20H2 · 21H1 · 21H2 · 22H2 |
| 28000 | `10.0.28000.x` | 28000.x | 26H1 |

**Windows version → file version** (unambiguous): strip the enablement
line down to its base — `RtlGetVersion` reporting 26300.9974 means the
kernel is file `10.0.26100.9974`, which is the corpus build to look up.

**File version → Windows version** (NOT unambiguous): the same file ships
on every enablement version of its line — file `10.0.26100.9974` runs on
24H2, 25H2, and 26H2 devices alike. Only the device knows which it took
(`RtlGetVersion`); the file version can only tell you the set. This is why
the corpus, the version dispatch, and every build page on the site key on
the file version: it is the exact identity of the binary, and the generated
C documents how to read it from the running kernel image.

---

## 2. Using the website

Open **https://project-dante.com**.

Every view has its own address, so links can be shared: the route lives after
the `#`, and filters are kept there too.

### Builds

The landing page lists every published build with its architecture, release
name, and content hash. Pick one to browse its types.

### Types

`#/build/<version>` lists that build's types — a few thousand rows of name,
kind and size.

- **Filter** is a substring match on the type name.
- **Sort** by clicking a column header (`name`, `kind`, `sizeof`); clicking the
  active column flips the direction.
- **Paginate** with the pager: first / previous / next / last, or type a page
  number. **per page** offers 100, 250, 500, 1000 or *all* (the default is 100).

The whole list state — filter, sort, page, page size — lives in the URL, so
`#/build/<version>?sort=sizeof&dir=desc&page=4&size=250` is a link you can
share and it reopens exactly there.

### Type detail

`#/type/<name>/<version>` shows one type:

- the **rendered C declaration**, exactly as the compiler laid it out,
- a **member table** with each member's offset, bit width and resolved type.

Type names inside the C are links — click `struct _KPROCESS` and you land on
`_KPROCESS` in the same build. That is how you walk a structure graph.

### Symbols

`#/symbols/<version>` lists the build's public symbols, with the same
filter / sort / pagination as the type list: sort by `name`, `rva`, `section`
or `kind`, and page through the ~52,000 symbols with the same per-page control.
A symbol marked `fn` is a function; `data` symbols are globals.

The start RVA of a symbol depends on its position within the section, so sorting
by RVA answers "what sits near the front of the image" rather than "what changed".

Every symbol name links to `#/symbol/<name>`: its cross-build RVA history.
Runs are grouped under presence intervals — absence between intervals is
shown as its own row, never inherited — and the page carries the generated
lookup function with a copy button, plus a widget that resolves one
`(build line, UBR)` and reports whether the answer is `observed`,
`interpolated`, or refused with a reason.

### Diff

`#/diff` compares two builds. Choose the two builds, choose **what** to
compare, and list what you care about:

| What | You enter | You get |
|---|---|---|
| `types` | type names, e.g. `_EPROCESS, _KPROCESS` | per-field changes (moved, added, removed, type changed) |
| `symbols` | symbol names, e.g. `KiServiceTable, KiSystemCall64` | added / removed, and optionally RVAs moved |
| `fields` | paths, e.g. `_EPROCESS.Pcb.DirectoryTableBase` | the absolute offset in each build, and the delta |

Two things worth knowing:

- **Symbol RVA movement is opt-in.** Tick *include RVA movement* when you care
  where a symbol landed. Without it, a diff reports presence only — across
  thousands of symbols, RVA churn buries the signal.
- **Field paths are absolute.** `_EPROCESS.Pcb.DirectoryTableBase` reports the
  offset from the start of `_EPROCESS`, accumulated through `_KPROCESS` — the
  number you would hardcode.

The whole diff state (builds, mode, whitelist) is in the URL, so a comparison
is a link you can share or bookmark.

### Timeline

`#/timeline` follows one type across a range of builds and shows how its
layout evolved.

```
type    [ _EPROCESS ]
from    [ 10.0.26100.863 ]     to [ 10.0.28000.3614 ]
fields  [ leave empty for every field — e.g. VadRoot, ActiveProcessLinks ]
```

- **fields** narrows the history to the members you care about. Leave it empty
  for every field. The value lives in the URL, so a filtered history is a
  shareable link.
- **The range is not capped.** Builds whose layout did not change are not
  listed separately — they inherit the previous state. Over the whole corpus,
  `_EPROCESS` has six distinct layouts across 78 builds, so a "78-build
  history" is really six rows.
- **changes** is the same pairwise table the diff view shows — one block per
  layout transition, with each field's kind (`ADDED`, `REMOVED`, `MOVED`), its
  offset delta and the offsets on either side. The index stores member offsets
  but not member types, so `TYPE_CHANGED` appears in `/diff` (which loads full
  builds) and not here.
- **absence is first-class.** Some types are missing from builds between
  their first and last appearance — absence *from the corpus*, which is not
  evidence the structure left the binary. The page names the absent spans
  ("absent (not in the corpus): …"), the moving-fields table gains a
  *present in* column, and the generated pseudocode returns `SIZE_MAX` inside
  those windows instead of an inherited offset.
- **pseudocode** is generated for the requested fields — a branch per layout
  state, or a single `#define` when the offset never moved. It is a collapsible
  block like the one in the diff view, so a long history does not push the
  change table off the screen.

You can also reach it from any type page — the **timeline** button next to
*diff against* opens that type's history across the whole published range.

### Inspect a PDB

`/inspect` decodes a PDB (or a PE such as a `.dll` or `.exe`) **in your
browser**. The file is read by a WebAssembly decoder running in a Web Worker,
so it never leaves your machine and nothing is uploaded. Drop a file on the
page or pick one with the file chooser.

The page first identifies the file: whether it is a PDB or a PE, the machine
(x64 or arm64), its PDB GUID and age, and the PDB's file name.

- **Already in the corpus.** If that exact build is published here, the page
  says so and links to it, and offers *parse anyway* for a local copy.
- **Not quite the same build.** Some builds share a PDB GUID across
  architectures. A GUID on its own is never treated as a match: the page names
  the builds that share the GUID and makes clear they are not this build.
- **Symbols only.** Some PDBs carry public symbols but no type information
  (`netio.sys`, `ci.dll`). That is a valid result; the page lists the symbols.

A finished parse shows a searchable type list, and for a chosen type its
fields with offsets and bit positions, and the rendered C declaration. Every
local result carries a *local analysis — not corpus validated* badge: the
corpus is checked by the pipeline's own gates, and a file parsed in your
browser is not.

Limits and failure states, each shown on the page with a reason:

- **x86 files are refused.** The decoder handles x64 and arm64.
- **Files over 64 MB are refused.**
- **A file that is not a PDB or a PE** gives a plain explanation, as does a
  damaged file.
- **Records the decoder does not recognise** are counted and listed in a
  banner rather than hidden. The decoder keeps the last of two types that share
  a name; the page says when that has happened.

Fetching a PDB from Microsoft's symbol server is optional and only happens if
you agree to it. The request goes to this site's API, which downloads the PDB
from `msdl.microsoft.com` and passes it back, so the API sees your IP address
and which PDB you asked for, and Microsoft sees the API's address rather than
yours. A link that
reproduces a parse of a public PDB carries only that PDB's name, GUID, age and
architecture, so it reveals nothing about the files on your machine, and
following one never starts a download on its own.

Nothing is stored in your browser unless you turn on the *keep a local copy*
toggle, which is off by default.

---

## 3. Using the API

Base URL:

```
https://api.project-dante.com
```

### Conventions

| | |
|---|---|
| Authentication | none — the corpus is public |
| Format | JSON; errors are RFC 7807 `application/problem+json` |
| Method | `GET` everywhere, plus `POST /diff` and `POST /rva-fn` for bulk whitelists |
| CORS | allowlisted origins only (never `*`); responses carry `Vary: Origin` |
| Caching | edge-cached; honor `Cache-Control` (see each endpoint) |
| Rate limits | none published; be a good citizen |

Errors look like:

```json
{
  "type": "about:blank",
  "title": "Not found",
  "status": 404,
  "detail": "type _NOPE not in 10.0.28000.3614"
}
```

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/builds` | the corpus index: builds + reverse type index |
| GET | `/builds/:version/types` | type list for one build |
| GET | `/builds/:version/types/:name` | one type: rendered C + members |
| GET | `/builds/:version/downloads` | msdl PE + PDB download links for one build |
| GET | `/pdb?name=&guid=&age=` | stream one PDB through from Microsoft's symbol server |
| GET | `/types/:name/builds` | which builds publish a type |
| GET | `/symbols?q=&build=` | symbol search within a build |
| GET | `/symbols/diff?from=&to=` | symbol changes between two builds |
| GET | `/diff?from=&to=` | whitelisted diff (types, symbols, fields) |
| GET | `/timeline?type=&fields=&from=&to=` | per-field offset history across builds |
| GET | `/rva-fn?symbol=` | generated version-dispatch C for one symbol's RVA |
| GET | `/rva-fn?names=a,b,c` | the same, in bulk (max 32) |
| GET | `/corpus-log` | what happened to the corpus: builds added/quarantined/re-derived, with dates |
| POST | `/diff` | the same, with a JSON body |
| POST | `/rva-fn` | bulk C emission from `{"symbols":[...]}` (max 32) |

---

### GET /builds

The corpus index: every published build. Sorted newest-first.

The reverse type index (`type → binary → builds`) is **not** included: at the
full corpus it is over 30 MB, past the 25 MiB a single KV value can hold, so it
is served per type by [`GET /types/:name/builds`](#get-typesnamebuilds).

```bash
curl https://api.project-dante.com/builds
```

```json
{
  "format": 1,
  "updated": "2026-12-02T00:12:11.000Z",
  "builds": [
    {
      "buildnumber": "10.0.28000.3614",
      "arch": "x64",
      "binary": "ntoskrnl.exe",
      "family": "Windows 11",
      "osname": "26H1",
      "pdbGuid": "727ccec0-d755-5847-c444-4de4a55320f0",
      "pdbAge": 6,
      "buildHash": "d6e12d862697...",
      "timestamp": 1484121869,
      "file": "dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br",
      "rv": 2
    }
  ]
}
```

`builds` is sorted newest-first. `Cache-Control: public, max-age=300`.

---

### GET /corpus-log

What happened to the corpus itself, derived from the git history of the store
index (the index records no dates; the commits that changed it do). Event
kinds: `baseline_import`, `build_added`, `build_removed`, `build_quarantined`,
`build_reinstated`, `builds_republished` (a renderer re-derive, aggregated per
namespace). The `changes` map is per-namespace layout-change counts from the
timelines — a build's `count` is the number of types whose timeline marks it
as a change point, with `from` naming the predecessor for a pre-filled diff.
The site renders this at `/changelog`.

```bash
curl https://api.project-dante.com/corpus-log
```

```json
{
  "format": 1,
  "cursor": "c944613dfd24",
  "events": [
    {
      "at": "2026-12-24T09:48:10+07:00",
      "commit": "c944613dfd24",
      "kind": "build_quarantined",
      "binary": "ntoskrnl.exe",
      "arch": "arm64",
      "buildnumber": "10.0.28000.2336",
      "reason": "shared PDB GUID across arches",
      "pdbTrueArch": "x64"
    }
  ],
  "changes": {}
}
```

`Cache-Control: public, max-age=300`.

---

### GET /dump

One build's entire document: every type, every symbol, the type table. This is
what the site reads at runtime instead of shipping a copy of the corpus in its
static bundle.

```bash
curl "https://api.project-dante.com/dump?version=10.0.28000.3614"
```

Optional `arch` (default `x64`) and `binary` (default `ntoskrnl.exe`). Returns
the same shape the store holds, as **brotli-compressed bytes** — the platform
strips `Content-Encoding` on Worker responses, so a client that wants JSON
must decode brotli itself (`curl` piping to a file plus a decode step, or a
runtime with a brotli decoder; browsers and standard HTTP clients handle it
transparently when the header survives the platform). `Cache-Control:
public, max-age=86400` — a build's document does not change once published.

Missing `version` is a `400`; an unpublished build is a `404`.

---

### GET /builds/:version/types

Summary rows for every type published in the build.

```bash
curl https://api.project-dante.com/builds/10.0.28000.3614/types
```

```json
[
  { "name": "__WIL__WNF_STATE_NAME", "kind": "struct", "sizeof": 8 },
  { "name": "_LIST_ENTRY", "kind": "struct", "sizeof": 16 }
]
```

`kind` is one of `struct`, `union`, `enum`. `sizeof` is bytes.
`Cache-Control: public, max-age=86400, stale-while-revalidate=604800`.

---

### GET /builds/:version/downloads

Direct download links for the build's **PE** and **PDB**, pointing at
Microsoft's public symbol server — the corpus never re-hosts binaries; these
are the same URLs the ingest pipeline fetched the artifacts from. Links are
computed from the index at request time (no storage, no R2 operations).

```bash
curl https://api.project-dante.com/builds/10.0.28000.3614/downloads
```

```json
{
  "binary": "ntoskrnl.exe",
  "arch": "x64",
  "buildnumber": "10.0.28000.3614",
  "pdb": {
    "name": "ntkrnlmp.pdb",
    "guid": "b14557a9-9c5e-a9a5-8ae8-d68448d96a93",
    "age": 1,
    "url": "https://msdl.microsoft.com/download/symbols/ntkrnlmp.pdb/B14557A99C5EA9A58AE8D68448D96A9361/ntkrnlmp.pdb"
  },
  "pe": {
    "timestamp": 1719000000,
    "sizeOfImage": 21336064,
    "sha256": "f231c7830318cfea43e12be4d61ba2a8eed4f7ecd155330a6b979d9553f9a5ae",
    "url": "https://msdl.microsoft.com/download/symbols/ntoskrnl.exe/6676738C1458C00/ntoskrnl.exe"
  },
  "source": "https://msdl.microsoft.com/download/symbols"
}
```

Notes:

- The PDB name is the one the PE's debug directory declares — `ntkrnlmp.pdb`
  for the kernel (both arches), `fltMgr.pdb` for the filter manager — **not**
  derivable from the module name. The `age` in the link is the debug
  directory's RSDS age (1 on every corpus build) — the PDB **header** age
  the rest of the API reports (`pdbAge`) is a different number, and msdl
  404s it.
- `pe.sha256` is the downloaded file's digest (winbindex's identity), so a
  downloader can verify the bytes against the build that was indexed.
- Links are live pointers into Microsoft's server: every corpus build had a
  working PDB at ingest time, but availability is Microsoft's, not ours.
- A build whose PE identity is no longer resolvable (one arm64 orphan) has
  `"pe": null` — the PDB link always answers.
- `Cache-Control: public, max-age=86400, stale-while-revalidate=604800`.

---

### GET /pdb?name=&guid=&age=

Streams one PDB from Microsoft's public symbol server through the API. The
browser cannot fetch msdl itself (its redirect carries no CORS header), so the
site's `/inspect` page uses this route, with the visitor's consent, to fetch the
PDB a dropped PE names.

```bash
curl -o ntkrnlmp.pdb \
  "https://api.project-dante.com/pdb?name=ntkrnlmp.pdb&guid=b14557a9-9c5e-a9a5-8ae8-d68448d96a93&age=1"
```

Parameters are validated strictly, so this is a PDB route and not a general
proxy:

- `name` — the PDB file name (`[A-Za-z0-9_.-]{1,128}.pdb`; `..` is refused)
- `guid` — 32 hex digits, with or without dashes
- `age` — the debug directory's RSDS age (1 on every corpus build), **not** the
  PDB-header age the rest of the API reports

Responses: `200` with `application/octet-stream` and `Cache-Control: no-store`
(the bytes are never cached at the edge); `400` for a malformed parameter; `404`
when the symbol server has no such PDB; `502` when it cannot be reached. Errors
are `application/problem+json`. Only `GET` is answered.

The request to the symbol server carries none of the caller's identifying
headers (`CF-Connecting-IP`, `X-Forwarded-For`, `True-Client-IP`, `X-Real-IP` are
set to empty), so Microsoft learns the API's address, not the caller's.

---

### GET /builds/:version/types/:name

One type: the rendered C declaration, plus the structured members.

```bash
curl https://api.project-dante.com/builds/10.0.28000.3614/types/_LIST_ENTRY
```

```json
{
  "name": "_LIST_ENTRY",
  "id": 4212,
  "kind": "struct",
  "sizeof": 16,
  "data": [
    { "name": "Flink", "id": 4210, "offset": 0, "ordinal": 0 }
  ],
  "cSource": "//0x10 bytes (sizeof)\nstruct _LIST_ENTRY\n{\n    struct _LIST_ENTRY* Flink;  //0x0\n};",
  "fields": [
    {
      "name": "Flink",
      "id": 4210,
      "offset": 0,
      "ordinal": 0,
      "type": "struct _LIST_ENTRY*"
    }
  ],
  "build": "10.0.28000.3614",
  "buildHash": "d6e12d862697..."
}
```

- `data` — raw member rows: `offset` is relative to this type, `id` is the
  type index in the build's `typeTable`.
- `fields` — the same rows with `type` resolved to a display name, primitives
  included. This is the convenient form; `data` is the raw one.
- `cSource` — the rendered declaration. Bitfields render with their widths
  (`ULONG JobNotReallyActive:1;`) and anonymous unions are reconstructed
  (`union { … struct { … } };`).

`Cache-Control: public, max-age=86400, stale-while-revalidate=604800`.

A missing type is `404`:

```json
{ "type": "about:blank", "title": "Not found", "status": 404,
  "detail": "type _NOPE not in 10.0.28000.3614" }
```

---

### GET /types/:name/builds

Which builds publish a given type. Use it to find the versions worth diffing.

```bash
curl https://api.project-dante.com/types/_EPROCESS/builds
```

```json
{
  "name": "_EPROCESS",
  "locations": { "ntoskrnl.exe": ["10.0.28000.3614", "10.0.28000.3501"] }
}
```

An unknown type returns `404`. `Cache-Control: public, max-age=300`.

---

### GET /symbols

Substring search over one build's public symbols. `build` is required.

```bash
curl "https://api.project-dante.com/symbols?q=KiServiceTable&build=10.0.28000.3614"
```

```json
[
  { "name": "KiServiceTable", "rva": 927296, "section": 1, "isFunction": false }
]
```

At most **200** results. `isFunction` distinguishes code from data.
`Cache-Control: public, max-age=300`.

Omitting `build` is `400`:

```json
{ "type": "about:blank", "title": "Bad request", "status": 400,
  "detail": "build= is required" }
```

---

### GET /symbols/diff

Symbol changes between two builds. **Presence is the default dimension**:
across thousands of symbols, RVAs move on essentially every build, so
unrestricted RVA reporting buries the signal.

| Parameter | Meaning |
|---|---|
| `from`, `to` | build versions (required) |
| `symbols` | comma-separated whitelist — only these are considered |
| `rva` | `1` to report RVA movement |

```bash
curl "https://api.project-dante.com/symbols/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&symbols=KiServiceTable,KiSystemCall64&rva=1"
```

```json
{
  "from": "10.0.28000.3501",
  "to": "10.0.28000.3614",
  "counts": { "total": 2, "MOVED": 2 },
  "changes": [
    { "name": "KiServiceTable", "kind": "MOVED", "rva": 927296,
      "fromRva": 927456, "toRva": 927296, "rvaDelta": -160 },
    { "name": "KiSystemCall64", "kind": "MOVED", "rva": 7684800,
      "fromRva": 7681984, "toRva": 7684800, "rvaDelta": 2816 }
  ]
}
```

**A whitelist reports every requested name**, including ones that did not
change — for someone hardcoding an offset, "unchanged" is an answer.

Kinds: `ADDED`, `REMOVED`, `MOVED`, `UNCHANGED`, `NOT_FOUND`.

- `MOVED` appears only with `rva=1`.
- `UNCHANGED` appears only under a whitelist.
- `NOT_FOUND` means the name exists in neither build — usually a typo.

With `rva=1`, each row carries `fromRva`, `toRva` and `rvaDelta`
(`toRva - fromRva`).

`Cache-Control: public, max-age=300`.

---

### GET /rva-fn

The cross-build counterpart to `/symbols`: one symbol's RVA across the whole
corpus, as a version-dispatch C function you compile into your tool.

```bash
curl "https://api.project-dante.com/rva-fn?symbol=PsActiveProcessHead"
```

```c
// PsActiveProcessHead — RVA across Windows kernel builds (ntoskrnl.exe, x64)
// Project Dante — /rva-fn?symbol=PsActiveProcessHead
// Semantics: the newest OBSERVED build at or before yours, within the
// same build line. Unobserved UBRs interpolate; absence windows and
// unknown builds return DANTE_RVA_UNKNOWN, never a stale RVA.
#define DANTE_RVA_UNKNOWN ((size_t)-1)

size_t PsActiveProcessHead_rva_x64(uint32_t buildNumber, uint32_t ubr) {
    if (buildNumber == 28000 && ubr >= 100) return 0x3001F0;
    if (buildNumber == 28000) return 0x3001F0; // line floor

    if (buildNumber == 26100 && ubr > 1000 && ubr < 3000) return DANTE_RVA_UNKNOWN; // absent in this window
    if (buildNumber == 26100 && ubr >= 3000) return 0x2000;
    if (buildNumber == 26100 && ubr >= 1000) return 0x1000;
    if (buildNumber == 26100) return 0x1000; // line floor

    return DANTE_RVA_UNKNOWN; // build not in this corpus
}
```

**Semantics.** Every condition carries `buildNumber == <line>`, so a query
can only ever match its own build line — a caller without a UBR (pass `0`)
gets that line's floor, never the previous line's newest run. Within the
line, the answer is the newest observed run at or before the caller's UBR.
Observed absence windows return `DANTE_RVA_UNKNOWN` exactly; when a symbol
is absent through a line's observed end, everything after its last run is
unknown too. The sentinel is `-1`, never `0` — RVA 0 is a real address
(`__guard_fids_table` sits there in 10240).

`&fmt=json` returns the data behind the C — `{symbol, fn, generation, runs,
presence, cSource}` — one fetch the site's symbol page reuses.

`&build=<line>&ubr=<n>` answers one `(build, UBR)` with its provenance
instead of a guess:

```json
{"symbol": "PsActiveProcessHead", "build": 26100, "ubr": 3500,
 "rva": 8192, "interpolated": true, "resolvedFrom": "10.0.26100.3000"}
```

`"observed": true` means the exact build is in the corpus and carries the
symbol; `"interpolated": true` means the UBR is unobserved and the bounding
observed builds agree; `rva: null` with a `detail` means they do not agree —
a presence or RVA change between them — and the endpoint reports that
rather than guessing.

**Bulk.** `names=a,b,c` (max 32; one R2 read per symbol) or
`POST /rva-fn` with `{"symbols": [...]}` returns one entry per name,
`ok: false` for names not in the index. Larger whitelists split client-side.
Unknown names in a single-symbol query get a `problem+json` 404 with
`suggestions` from the name index.

`Cache-Control: public, max-age=3600` on the C and `fmt=json` — the
output is deterministic per corpus generation, but an hour bounds how long a
renderer fix can be served stale; `max-age=300` on lookups.

---

### GET /diff

The whitelisted diff: types, symbols and field paths in one request. At least
one of `types`, `symbols`, `fields` is required — diffing everything is not a
supported operation.

| Parameter | Meaning |
|---|---|
| `from`, `to` | build versions (required) |
| `types` | comma-separated type names |
| `symbols` | comma-separated symbol names |
| `fields` | comma-separated field paths (`Type.Member.Sub`) |
| `rva` | `1` to report symbol RVA movement |

```bash
curl "https://api.project-dante.com/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&types=_EPROCESS&symbols=KiServiceTable\
&fields=_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"
```

```json
{
  "from": "10.0.28000.3501",
  "to": "10.0.28000.3614",
  "types": [
    { "name": "_EPROCESS", "status": "UNCHANGED", "changes": [] }
  ],
  "symbols": {
    "counts": { "total": 1, "MOVED": 1 },
    "changes": [
      { "name": "KiServiceTable", "kind": "MOVED", "rva": 927296,
        "fromRva": 927456, "toRva": 927296, "rvaDelta": -160 }
    ]
  },
  "fields": [
    { "spec": "_EPROCESS.UniqueProcessId", "kind": "UNCHANGED",
      "type": "_EPROCESS", "fieldPath": "UniqueProcessId",
      "fromOffset": 464, "toOffset": 464, "offsetDelta": 0,
      "fromType": "VOID*", "toType": "VOID*" },
    { "spec": "_EPROCESS.Pcb.DirectoryTableBase", "kind": "UNCHANGED",
      "type": "_EPROCESS", "fieldPath": "Pcb.DirectoryTableBase",
      "fromOffset": 40, "toOffset": 40, "offsetDelta": 0,
      "fromType": "ULONGLONG", "toType": "ULONGLONG" }
  ]
}
```

`Cache-Control: public, max-age=300`.

Each section also carries generated **pseudocode** describing build-aware
access — see [Generated pseudocode](#generated-pseudocode).

**Type results are shallow.** A type result reports the *root type's own*
members; named aggregates stay opaque, so `_EPROCESS` will not report changes
inside `_KPROCESS`. Whitelist the nested type separately if you need it.

Type `status`: `CHANGED`, `UNCHANGED`, `ADDED`, `REMOVED`, `NOT_FOUND`.
Type change kinds: `ADDED`, `REMOVED`, `MOVED`, `TYPE_CHANGED`,
`BITFIELD_CHANGED`, `VALUE_CHANGED`.

---

### POST /diff

The same computation as `GET /diff`, for whitelists that do not fit in a URL.
Measured against the deployment, roughly 52 KB of specs succeeds and ~104 KB
fails at the request line; many proxies stop at 8 KB (about 300 specs).

```bash
curl -X POST https://api.project-dante.com/diff \
  -H 'content-type: application/json' \
  -d '{
    "from": "10.0.28000.3501",
    "to": "10.0.28000.3614",
    "types": ["_EPROCESS"],
    "symbols": ["KiServiceTable"],
    "fields": ["_EPROCESS.Pcb.DirectoryTableBase"],
    "rva": true
  }'
```

Body fields mirror the query parameters. Each of `types`, `symbols`, `fields`
takes either strings or `{"spec": "..."}` objects:

```json
{ "fields": [{ "spec": "_EPROCESS.UniqueProcessId" }] }
```

The object form is the extension point for per-spec options. **Unknown keys are
refused**, not ignored — an option that silently does nothing is worse than an
error:

```json
{ "type": "about:blank", "title": "Bad request", "status": 400,
  "detail": "types entries support only \"spec\"; unknown: depth" }
```

Limits and behaviour:

- request body ≤ **1 MB** (`413` above that),
- invalid JSON is `400`,
- **`Cache-Control: no-store`** — a body too large for a URL was never
  cacheable, so POST results are never cached.

---

### GET /timeline

Per-field offset history for one type across a range of builds, plus
pseudocode describing the layout's evolution.

| Parameter | Meaning |
|---|---|
| `type` | type name (required) |
| `from`, `to` | the range, inclusive |
| `builds` | alternative to `from`/`to`: an explicit comma-separated list |
| `fields` | comma-separated member names or nested paths (`Pcb.DirectoryTableBase`) |

```bash
curl "https://api.project-dante.com/timeline\
?type=_EPROCESS&fields=VadRoot,ActiveProcessLinks\
&from=10.0.26100.1301&to=10.0.28000.3614"
```

```json
{
  "type": "_EPROCESS",
  "from": "10.0.26100.1301",
  "to": "10.0.28000.3614",
  "builds": ["10.0.26100.1301", "10.0.26100.1455", "…"],
  "states": [
    { "from": "10.0.26100.863", "sizeof": 2112, "fields": { "VadRoot": 1176 } },
    { "from": "10.0.26100.3037", "sizeof": 2112, "fields": { "VadRoot": 1176 } },
    { "from": "10.0.28000.1575", "sizeof": 2112, "fields": { "VadRoot": 1176 } }
  ],
  "fieldHistories": [
    { "path": "VadRoot",
      "points": [ { "build": "10.0.26100.863", "offset": 1176 },
                  { "build": "10.0.28000.1575", "offset": 1176 } ],
      "presence": [ { "from": "10.0.26100.863", "to": "10.0.28000.3614" } ] }
  ],
  "presence": [ { "from": "10.0.26100.1301", "to": "10.0.28000.3614" } ],
  "transitions": [
    { "from": "10.0.26100.863", "to": "10.0.26100.3037",
      "changes": [ { "path": "FreezeWorkLinks", "kind": "ADDED", "toOffset": 2056 } ] }
  ],
  "pseudocode": "// _EPROCESS evolution across 3 layout state(s)\n//   range: 10.0.26100.1301 -> 10.0.28000.3614, 78 builds\n…"
}
```

**`states` are change points, not builds.** A build whose layout matches the
previous state's is not listed — it inherits. That is why a range can span the
whole corpus: measured over 78 builds, `_EPROCESS` has **6 distinct layouts**,
and all 2,270 types together have 1.3 states each. There is no build-count
cap.

**`presence` is the exception to inheritance.** It lists the observed builds
(inside the range) where the corpus actually contains the type — merged across
contiguous builds, never across a gap. 138 of the 2,445 types are missing from
builds between their first and last appearance; a gap means the type is absent
*from the corpus*, not that the structure left the binary. The generated
pseudocode returns `SIZE_MAX` inside every absence window (using
`WINVER_AFTER` for the exclusive bounds), and a field removed and re-added
gets the same treatment — an absent build never receives an inherited offset.

A `from` before the first change point still resolves: the state in effect at
the start of the range is included as the first entry.

The pseudocode header names **the range you asked for**, not the last change
point — those differ, because the newest state begins before `to` and then
holds to the end of the range.

`fields` narrows the response to the members you care about — the same
whitelist the site's timeline input sends. Omit it for every member (still
small: a state is one offset per field).

Offsets are byte offsets from the start of the type. A field absent from a
state reports `null` in `fieldHistories`, not `0`.

`Cache-Control: public, max-age=300`. Errors: `400` for a missing type or
range, `404` when the type has no state in that range.

**Nested paths work here.** `Pcb.DirectoryTableBase` walks `_EPROCESS` into
`_KPROCESS` and accumulates offsets, reporting the absolute value — `0x28`.
The index stores a member's type name when that member is a named aggregate
(13% of members), which is what makes the descent possible. A path may also
name its own root (`_EPROCESS.Pcb.DirectoryTableBase`).

A nested type has its own change points, so its states do not line up with
the root's by position; the offset is looked up **by build**. A segment that
does not resolve reports `null` for that state rather than a wrong number.

---

## Generated pseudocode---

## Generated pseudocode

Every diff and the timeline return a `pseudocode` string: a small,
copy-pasteable sketch of build-aware access, so you do not have to translate
the JSON into code by hand.

**Type diff** — a layout comparison, an explanation when a field insertion
shifted everything after it, and a per-build dispatch for moved fields:

```
// _EPROCESS: layout comparison
//   from: 10.0.26100.9974 (sizeof 0x840)
//   to:   10.0.28000.3614 (sizeof 0x840)

// A new field (VOID* ) was inserted at 0x808; every field at or after
// 0x808 shifted uniformly by +8 bytes.

#define WINVER_IS(b, u) \
    (buildNumber == (b) && ubr == (u))

if (WINVER_IS(28000, 3614)) {
    freezeWorkLinks = *(typeof(FreezeWorkLinks)*)(base + 0x810);
} else if (WINVER_IS(26100, 9974)) {
    freezeWorkLinks = *(typeof(FreezeWorkLinks)*)(base + 0x808);
}

// Added:
//   + JobCpuPartitionObject @ 0x808 (VOID*)
```

**Equality, not a range.** A diff establishes exactly two builds: these
offsets *at `to`*, those *at `from`*. It knows nothing about the builds
between or after them, so the guard is `WINVER_IS`. The timeline's
`WINVER_AT_LEAST` is a stronger claim, and it is only made where it is true —
each of its thresholds is a real change point (the first build with that
layout).

**Symbol diff** — the RVA of each whitelisted symbol, per build. A symbol
whose RVA never changed collapses to a `#define`:

```
// KiServiceTable: RVA across builds
//   10.0.28000.3501: 0xe26e0
//   10.0.28000.3614: 0xe2640
// moved -160 (0xe26e0 -> 0xe2640)

uintptr_t KiServiceTable_rva(uint32_t buildNumber, uint32_t ubr) {
    if (WINVER_AT_LEAST(28000, 3614)) return 0xe2640;
    if (WINVER_AT_LEAST(28000, 3501)) return 0xe26e0;
    return ((uintptr_t)-1); // build not in this range
}
```

The fallback is `-1`, never `0`: RVA 0 is a real address for some symbols
(`__guard_fids_table` in 10240), so 0 cannot also mean "absent".

**Field-path diff** — the absolute offset of each requested field, per build:

```
// _EPROCESS.Pcb.DirectoryTableBase: offset across builds
//   10.0.28000.3501: 0x28
//   10.0.28000.3614: 0x28
// unchanged: 0x28 in both builds
// type: ULONGLONG

#define EPROCESS_PCB_DIRECTORYTABLEBASE_OFFSET 0x28
```

**Timeline** — a chronological change log, a build dispatch for fields whose
offset varies, and the stable fields with their offsets. Builds that share an
offset collapse into a single range check, so a long history stays readable:

```
// Compare against the KERNEL's version (build + UBR) — query the
// running ntoskrnl.exe's version resource, not RtlGetVersion: on
// enablement releases (25H2/26H2) the OS reports the enablement line
// (e.g. 26300) while the kernel file stays on the base line (26100).
//   ubr: the kernel version's fourth component (0 when unobtainable
//   — older builds do not always set it)
#define WINVER_AT_LEAST(b, u) \
    (buildNumber > (b) || (buildNumber == (b) && ubr >= (u)))

// _EPROCESS.ActiveProcessLinks
size_t EPROCESS_ActiveProcessLinks_offset(uint32_t buildNumber, uint32_t ubr) {
    if (WINVER_AT_LEAST(22631, 1)) return 0x1d8;
    else if (WINVER_AT_LEAST(17763, 1)) return 0x2f0;
    else if (WINVER_AT_LEAST(14393, 0)) return 0x620;
    else if (WINVER_AT_LEAST(10240, 16384)) return 0x2f0;
    else return SIZE_MAX; // outside this range
}
```

Adjacent builds that share an offset collapse into one branch, and every
branch's bound is the FIRST version of its run: the branch above already
covers everything newer, so the bound is exact.

**Why `build + UBR` and not just the build number.** `10.0.26100.1301` and
`10.0.26100.9974` are the same build number but different layouts, so a
`dwBuildNumber`-only check cannot separate them. The UBR is a single registry
read:

```
HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion
    CurrentBuild / CurrentBuildNumber   "26100"
    UBR                                 DWORD   9974
```

Beware the usual traps: `Win32_OperatingSystem.Version`,
`[Environment]::OSVersion` and `Get-ComputerInfo` all omit the UBR
(`OSVersion.Version.Revision` is always 0). `ver`, `winver.exe` and the
registry value include it.

A caller who cannot read UBR passes `0` and gets build-level behaviour —
slightly conservative, never wrong *for layouts*, whose change points the
corpus observes densely. RVA dispatch is a different domain: addresses move
on essentially every build, so `/rva-fn` answers unobserved UBRs only when
the bounding observed builds agree, and says so (`interpolated`).

**Version strings are never emitted as literals.** `build == 10.0.28000.3614`
is not a valid C expression, which is why every condition compares a parsed
version instead.

Generated identifiers drop leading underscores (`_EPROCESS` →
`EPROCESS_…`): an identifier beginning with `_` and a capital is reserved in
C, so emitting one would be a defect in the sketch.

---

## 4. Field paths

A field path names a type and a member chain:

```
_EPROCESS.UniqueProcessId              direct member
_EPROCESS.Pcb.DirectoryTableBase       nested member
_EPROCESS.ActiveProcessLinks.Flink      into a nested struct
```

Resolution accumulates offsets through the chain, so the reported `toOffset`
is **absolute from the start of the root type** — the value you hardcode.
`_EPROCESS.Pcb` sits at `0x0` and `_KPROCESS.DirectoryTableBase` at `0x28`, so
the path reports `0x28`.

Notes:

- Only **named** aggregates can be descended into. Anonymous compiler structs
  have no name to address, so a path cannot walk through one.
- A member that is a bitfield reports its width.
- A path that does not resolve returns `UNRESOLVED` with the reason, and the
  request still succeeds — a typo should be visible, not fatal:

```json
{ "spec": "_EPROCESS.NoSuchField", "kind": "UNRESOLVED",
  "type": "_EPROCESS", "fieldPath": "NoSuchField",
  "detail": "no field NoSuchField in _EPROCESS" }
```

Field kinds: `MOVED`, `UNCHANGED`, `TYPE_CHANGED`, `ADDED`, `REMOVED`,
`UNRESOLVED`.

---

## 5. Recipes

### Hardcode an offset, and keep it honest

Find the current offset, then diff it against the builds you support:

```bash
# where is it today?
curl "https://api.project-dante.com/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&fields=_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"
```

Both of those are `UNCHANGED` across this pair. `fromOffset` / `toOffset` are
absolute, so the values are directly usable.

### Track a data symbol across releases

```bash
curl "https://api.project-dante.com/symbols/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&symbols=KiServiceTable,PspNotifyEnableMask&rva=1"
```

`KiServiceTable` reports `MOVED` with a `rvaDelta`; `PspNotifyEnableMask`
reports whatever it did, including `UNCHANGED`.

### Find which builds have a type, then diff them

```bash
# 1. list the builds
curl "https://api.project-dante.com/types/_EPROCESS/builds"

# 2. pick two versions from that list, oldest first
curl "https://api.project-dante.com/diff\
?from=10.0.28000.3501&to=10.0.28000.3614&types=_EPROCESS"
```

### From JavaScript

```js
const api = "https://api.project-dante.com";

const res = await fetch(
  `${api}/diff?from=10.0.28000.3501&to=10.0.28000.3614` +
  `&fields=_EPROCESS.Pcb.DirectoryTableBase`,
);
if (!res.ok) throw new Error((await res.json()).detail);
const { fields } = await res.json();
console.log(fields[0].toOffset.toString(16)); // "28"
```

---

## 6. Data model notes

- **Offsets are byte offsets** from the start of the containing type. `data`
  rows are relative to their own type; field paths report absolutes.
- **Bitfields** carry `bitfieldWidth` (bits). The storage unit is the member
  at `storageOffset`.
- **Anonymous unions** are flattened by the compiler into same-offset members.
  The rendered C reconstructs them (`union { … struct { … } };`).
- **Build identity** is `pdbGuid` + `pdbAge`. `buildHash` identifies the
  decoded content, so two entries with the same hash are the same data.
- **`typeTable`** is the build's type dictionary: `typeTable[id]` gives the
  kind, name, size, and — for pointers, arrays and modifiers — the target id.
  Primitives below index `0x1000` are CodeView built-ins and are included in
  the table when referenced.
- **Decoder version** is `rv`. It changes when the renderer changes, which is
  why a build can be republished with new `cSource` under the same version.

---

## 7. Limits and etiquette

- Both surfaces are read-only and free; no key, no quota.
- Responses are edge-cached, so repeated identical requests are cheap — prefer
  honoring `Cache-Control` over polling.
- Symbol search returns at most 200 rows; narrow the query instead of paging.
- POST is a query carrier only: `POST` anywhere else is `405`.

---

## 8. What is not in the corpus (yet)

- `x64` and `arm64` for every corpus binary — x86 is not in the corpus.
- Binaries are `ntoskrnl.exe`, `win32k.sys`, `fltmgr.sys`, `netio.sys`; the
  three drivers are still backfilling (their build counts grow with each CI
  run).
- Types and symbols only — no disassembly, no call graphs.
- Symbol RVA movement is reported, but symbols are not matched across renames.
