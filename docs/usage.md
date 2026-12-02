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

---

## 2. Using the website

Open **https://project-dante-site.pages.dev**.

Every view has its own address, so links can be shared: the route lives after
the `#`, and filters are kept there too.

### Builds

The landing page lists every published build with its architecture, release
name, and content hash. Pick one to browse its types.

### Types

`#/build/<version>` lists that build's types — a few thousand rows of name,
kind and size. Type into the filter box to narrow the list; the filter is a
substring match on the type name.

### Type detail

`#/type/<name>/<version>` shows one type:

- the **rendered C declaration**, exactly as the compiler laid it out,
- a **member table** with each member's offset, bit width and resolved type.

Type names inside the C are links — click `struct _KPROCESS` and you land on
`_KPROCESS` in the same build. That is how you walk a structure graph.

### Symbols

`#/symbols/<version>` lists the build's public symbols (name, RVA, section).
The filter box narrows the list. A symbol marked `fn` is a function; unmarked
symbols are data.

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

---

## 3. Using the API

Base URL:

```
https://project-dante-api.dante-worker.workers.dev
```

### Conventions

| | |
|---|---|
| Authentication | none — the corpus is public |
| Format | JSON; errors are RFC 7807 `application/problem+json` |
| Method | `GET` everywhere, plus `POST /diff` for bulk whitelists |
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
| GET | `/types/:name/builds` | which builds publish a type |
| GET | `/symbols?q=&build=` | symbol search within a build |
| GET | `/symbols/diff?from=&to=` | symbol changes between two builds |
| GET | `/diff?from=&to=` | whitelisted diff (types, symbols, fields) |
| POST | `/diff` | the same, with a JSON body |

---

### GET /builds

The corpus index. Also contains the reverse type index
(`type → binary → builds`), which is large — cache the response rather than
polling it.

```bash
curl https://project-dante-api.dante-worker.workers.dev/builds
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
      "osname": "26H2",
      "pdbGuid": "727ccec0-d755-5847-c444-4de4a55320f0",
      "pdbAge": 6,
      "buildHash": "d6e12d862697...",
      "timestamp": 1484121869,
      "file": "dumps/ntoskrnl.exe/x64/10.0.28000.3614.json.br",
      "rv": 2
    }
  ],
  "types": { "_LIST_ENTRY": { "ntoskrnl.exe": ["10.0.28000.3614"] } }
}
```

`builds` is sorted newest-first. `Cache-Control: public, max-age=300`.

---

### GET /builds/:version/types

Summary rows for every type published in the build.

```bash
curl https://project-dante-api.dante-worker.workers.dev/builds/10.0.28000.3614/types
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

### GET /builds/:version/types/:name

One type: the rendered C declaration, plus the structured members.

```bash
curl https://project-dante-api.dante-worker.workers.dev/builds/10.0.28000.3614/types/_LIST_ENTRY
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
curl https://project-dante-api.dante-worker.workers.dev/types/_EPROCESS/builds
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
curl "https://project-dante-api.dante-worker.workers.dev/symbols?q=KiServiceTable&build=10.0.28000.3614"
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
curl "https://project-dante-api.dante-worker.workers.dev/symbols/diff\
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
curl "https://project-dante-api.dante-worker.workers.dev/diff\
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
curl -X POST https://project-dante-api.dante-worker.workers.dev/diff \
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
curl "https://project-dante-api.dante-worker.workers.dev/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&fields=_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"
```

Both of those are `UNCHANGED` across this pair. `fromOffset` / `toOffset` are
absolute, so the values are directly usable.

### Track a data symbol across releases

```bash
curl "https://project-dante-api.dante-worker.workers.dev/symbols/diff\
?from=10.0.28000.3501&to=10.0.28000.3614\
&symbols=KiServiceTable,PspNotifyEnableMask&rva=1"
```

`KiServiceTable` reports `MOVED` with a `rvaDelta`; `PspNotifyEnableMask`
reports whatever it did, including `UNCHANGED`.

### Find which builds have a type, then diff them

```bash
# 1. list the builds
curl "https://project-dante-api.dante-worker.workers.dev/types/_EPROCESS/builds"

# 2. pick two versions from that list, oldest first
curl "https://project-dante-api.dante-worker.workers.dev/diff\
?from=10.0.28000.3501&to=10.0.28000.3614&types=_EPROCESS"
```

### From JavaScript

```js
const api = "https://project-dante-api.dante-worker.workers.dev";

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

- Only `ntoskrnl.exe` on `x64`, Windows 10 and 11.
- No x86 or ARM64.
- Types and symbols only — no disassembly, no call graphs.
- Symbol RVA movement is reported, but symbols are not matched across renames.
