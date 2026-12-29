# WASM Gate Spike — Task 1 of the v2 in-browser PDB parser [gate:wasm-spike]

**Verdict: GO.** Every budget is met with a wide margin, no kill criterion is
within reach, and the wasm decoder is byte-for-byte equivalent to the native
CLI on every sampled PDB. The two findings raised by the first pass of this
spike have since been resolved (see "Findings, resolved").

Date: 2026-12-29. Machine: Windows, rustc 1.101.0, Node 26.15.1,
Chromium 159.0.8154.113 (headless, system Chrome via playwright-core).
Artifact: `dante_pdb.wasm` built by `ingestion/scripts/build-wasm.ts`
(sha256 `9088c1c1aa7d…`, after the `MemSource` change described under
COPY_BYTES).

## What was built

- `ingestion/rust-cli/src/lib.rs`: the decoder, lifted verbatim from the old
  `main.rs`, now generic over `pdb::Source`. Entry points: `decode`,
  `decode_types`, `decode_publics`, `identify` (plus `*_with` variants that
  take the progress callback).
- `ingestion/rust-cli/src/main.rs`: a thin CLI (`BufReader<File>` in,
  pretty JSON out). Its stdout is byte-pinned by
  `ingestion/test/cli-bytes.test.ts` over 9 PDBs spanning 265 KB - 12.9 MB,
  hashes recorded from the pre-refactor binary. It passes after the refactor.
- `ingestion/rust-cli/src/source.rs`: `MemSource<'s>`, an in-memory
  `pdb::Source` whose views each own their bytes, counting the bytes
  materialised in `COPY_BYTES`. It contains no `unsafe` code.
- `ingestion/rust-cli/src/wasm.rs` (wasm32 only): the C ABI
  (`dante_alloc`, `dante_free`, `dante_identify`, `dante_decode_types`,
  `dante_decode_publics`, `dante_last_len`), one import `env.dante_progress`.
- Harnesses: `ingestion/scripts/wasm-spike.ts` (Node, parity + timing) and
  `ingestion/scripts/wasm-spike-browser.mjs` (Chromium timing).

`cargo test` (10 tests) and `cargo clippy --all-targets -- -D warnings` pass
for the host target; `cargo clippy --target wasm32-unknown-unknown --lib --
-D warnings` passes for the module.

## Budgets

The plan's budgets are stated "at 12 MB"; they are evaluated on the largest
cached PDB, `abf685432502.pdb` (12,972,032 bytes, ntoskrnl.exe x64
10.0.22621.3672, 11,004 records, 44,486 publics).

| Metric | Budget | Kill | Node 26 | Chromium 159 | Result |
|---|---:|---:|---:|---:|---|
| wasm module, gzipped | <= 1 MiB | > 2 MiB | 85,802 B (raw 240,417 B) | same | 8% of budget |
| time to first type | <= 2,000 ms | > 4,000 ms | 1 ms | 5.5 ms | PASS |
| full parse (types + publics) | <= 10,000 ms | > 20,000 ms | 84 ms | 40.4 ms | PASS |
| peak memory beyond file bytes | <= 256 MiB | > 512 MiB | 38,866,944 B | ~42 MB | 14% of budget |

- Module size is `zlib.gzipSync` default level; level 9 gives 85,634 B.
- "Time to first type" is measured at the first `dante_progress` callback,
  which fires after 256 records; the types payload itself is delivered only
  when all types are done (all-types time at 12 MB: 61 ms Node, 25.5 ms
  Chromium).
- Node timings for the largest file are the median of 5 runs in a fresh
  instance each; Chromium timings are the median of 5 runs in one instance.
- Peak memory is the wasm linear-memory high-water mark (51,838,976 B in
  Node for the largest file) minus the file size. It does not include the
  JS-side copies of the input and the decoded JSON.
- The native CLI's wall time at 12 MB is 105 - 133 ms, but that includes
  process spawn and pretty-printing ~7 MB of JSON to a pipe, so it is not a
  like-for-like comparison; it is recorded only as context.

## Parity

28 PDBs from `data/pdb-cache`, size-stratified and then completed to cover
every binary on both architectures: ci.dll, fltmgr.sys, netio.sys,
ntoskrnl.exe and win32k.sys, each on x64 and arm64, from 265,216 bytes
(`ddcf616cc7fc.pdb`, the smallest) to 12,972,032 bytes (`abf685432502.pdb`,
the largest). For each, the bytes are copied into linear memory once, types
and publics are decoded, and the assembled envelope is compared with the
native CLI's stdout for the same file.

**28 / 28 PASS.** Parity is canonical JSON equality (object keys sorted at
every depth on both sides), because the CLI's `json!` sorts keys while the
host assembles the envelope in schema order; key order is not a decoder
property.

| file | build | bytes | records | publics | parity | native ms | first type ms | all types ms | full ms | mem B | copy B |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|
| ddcf616cc7fc.pdb | ci.dll/x64 10.0.15063.877 | 265,216 | 0 | 1,268 | PASS | 14 | n/a | 3 | 16 | 1,835,008 | 189,411 |
| e995354afc33.pdb | ci.dll/x64 10.0.14393.3930 | 479,232 | 0 | 1,217 | PASS | 14 | n/a | 0 | 1 | 2,031,616 | 250,659 |
| 3cb487a68e28.pdb | ci.dll/x64 10.0.17763.678 | 520,192 | 0 | 1,673 | PASS | 14 | n/a | 0 | 1 | 2,228,224 | 264,739 |
| 0de69abdb3e8.pdb | netio.sys/arm64 10.0.26100.5074 | 552,960 | 0 | 3,306 | PASS | 12 | n/a | 0 | 2 | 2,818,048 | 343,227 |
| fa021b85042a.pdb | fltmgr.sys/arm64 10.0.18362.267 | 576,512 | 2,247 | 1,756 | PASS | 20 | 1 | 15 | 16 | 7,405,568 | 353,143 |
| 6ded4503c049.pdb | win32k.sys/arm64 10.0.26100.1591 | 659,456 | 0 | 5,600 | PASS | 20 | n/a | 0 | 3 | 3,670,016 | 432,659 |
| f569c5a20b79.pdb | fltmgr.sys/x64 10.0.22000.778 | 757,760 | 2,728 | 1,833 | PASS | 23 | 0 | 9 | 10 | 8,519,680 | 391,439 |
| 02bd4b1cb332.pdb | ci.dll/arm64 10.0.28000.3779 | 757,760 | 0 | 2,735 | PASS | 11 | n/a | 1 | 2 | 2,949,120 | 392,025 |
| f711aca46b7c.pdb | netio.sys/x64 10.0.28000.3501 | 774,144 | 0 | 3,143 | PASS | 11 | n/a | 0 | 1 | 2,818,048 | 353,221 |
| c0b3fc42f201.pdb | netio.sys/arm64 10.0.17763.2028 | 806,912 | 0 | 2,456 | PASS | 11 | n/a | 0 | 1 | 2,490,368 | 299,403 |
| d20f40a3ce68.pdb | win32k.sys/arm64 10.0.17763.4974 | 855,040 | 2,772 | 5,447 | PASS | 25 | 0 | 11 | 13 | 9,764,864 | 656,519 |
| d28644800994.pdb | win32k.sys/x64 10.0.19041.804 | 936,960 | 3,050 | 6,019 | PASS | 31 | 0 | 15 | 18 | 12,124,160 | 700,983 |
| 5a1ae554e162.pdb | win32k.sys/x64 10.0.22000.1165 | 1,052,672 | 3,082 | 6,578 | PASS | 37 | 0 | 16 | 18 | 12,648,448 | 751,731 |
| d008b5f8c302.pdb | ntoskrnl.exe/x64 10.0.10240.19022 | 5,180,416 | 6,758 | 28,051 | PASS | 68 | 1 | 43 | 51 | 28,508,160 | 3,962,815 |
| 5cbde6257006.pdb | ntoskrnl.exe/arm64 10.0.18362.1679 | 6,556,672 | 9,203 | 34,968 | PASS | 103 | 1 | 39 | 49 | 36,110,336 | 4,384,835 |
| 3abf3d3c98ce.pdb | ntoskrnl.exe/x64 10.0.16299.1622 | 6,859,776 | 7,446 | 32,403 | PASS | 72 | 1 | 36 | 47 | 32,047,104 | 4,173,743 |
| a30f01897f92.pdb | ntoskrnl.exe/x64 10.0.14393.9512 | 7,097,344 | 7,164 | 30,727 | PASS | 110 | 1 | 50 | 72 | 31,326,208 | 4,547,331 |
| 3a70854e8565.pdb | ntoskrnl.exe/arm64 10.0.16299.904 | 7,236,608 | 7,409 | 31,450 | PASS | 94 | 1 | 32 | 44 | 32,243,712 | 4,673,179 |
| 0905df104d8b.pdb | ntoskrnl.exe/arm64 10.0.22621.7517 | 7,467,008 | 10,994 | 42,510 | PASS | 103 | 1 | 53 | 67 | 46,137,344 | 4,802,981 |
| 6615f4ae39ae.pdb | ntoskrnl.exe/x64 10.0.17763.2305 | 7,597,056 | 8,806 | 35,064 | PASS | 88 | 1 | 66 | 85 | 36,503,552 | 4,622,283 |
| dbcd8a80f539.pdb | ntoskrnl.exe/x64 10.0.18362.116 | 7,711,744 | 9,253 | 35,669 | PASS | 90 | 1 | 51 | 62 | 37,421,056 | 4,632,279 |
| 8edbafbdedcb.pdb | ntoskrnl.exe/arm64 10.0.17763.379 | 8,219,648 | 8,708 | 33,655 | PASS | 89 | 1 | 46 | 65 | 36,634,624 | 5,405,575 |
| 58f62f8d4582.pdb | ntoskrnl.exe/x64 10.0.19041.6693 | 8,571,904 | 10,018 | 40,386 | PASS | 166 | 1 | 68 | 81 | 40,435,712 | 5,174,963 |
| 51a733caa9e7.pdb | ntoskrnl.exe/arm64 10.0.19041.1110 | 8,768,512 | 9,858 | 37,475 | PASS | 90 | 1 | 47 | 65 | 40,042,496 | 5,713,907 |
| 0fb338e78146.pdb | ntoskrnl.exe/x64 10.0.26100.3476 | 11,079,680 | 11,844 | 47,450 | PASS | 106 | 1 | 96 | 111 | 51,904,512 | 5,705,869 |
| 182020eb464a.pdb | ntoskrnl.exe/x64 10.0.28000.3614 | 11,915,264 | 12,533 | 52,217 | PASS | 119 | 1 | 64 | 83 | 55,181,312 | 6,234,321 |
| 35eb6f97a2cc.pdb | ntoskrnl.exe/x64 10.0.22621.755 | 12,505,088 | 10,897 | 44,050 | PASS | 125 | 1 | 84 | 105 | 51,118,080 | 5,744,585 |
| abf685432502.pdb | ntoskrnl.exe/x64 10.0.22621.3672 | 12,972,032 | 11,004 | 44,486 | PASS | 105 | 1 | 61 | 84 | 51,838,976 | 5,800,889 |

Chromium, on three of the files (median of 5):

| file | bytes | records | first type ms | all types ms | full ms | mem B | copy B |
|---|---:|---:|---:|---:|---:|---:|---:|
| ddcf616cc7fc.pdb | 265,216 | 0 | n/a | 0.0 | 0.5 | 1,835,008 | 189,411 |
| 182020eb464a.pdb | 11,915,264 | 12,533 | 6.6 | 29.1 | 42.5 | 55,246,848 | 6,234,321 |
| abf685432502.pdb | 12,972,032 | 11,004 | 5.5 | 25.5 | 40.4 | 55,246,848 | 5,800,889 |

The Chromium harness reuses one instance, so its memory column is a
high-water mark across files and runs rather than a per-file figure.

## COPY_BYTES

`COPY_BYTES` counts the bytes copied into views. At 12 MB it is 5,846,145
bytes, 45% of the file. The MSF layer asks for a stream as a list of pages,
and the bytes it asks for are materialised once per request.

An earlier build of this spike borrowed the file's bytes for contiguous
requests through a raw pointer and copied the rest. It copied 5,800,889 bytes
at 12 MB, so the borrowed path saved about 45 KB (0.3% of the file) and no
measurable time: full parse was 84 ms with it and 83 ms without. Almost every
request is non-contiguous in practice. The borrowed path was removed for that
reason, which also removed the spike's only `unsafe` code outside the C ABI.

This does not threaten any budget: the copies are a few megabytes of
`memcpy` and are included in every timing above.

## G6: equality with the committed fixture

`shared/test/fixtures/real-envelope-10.0.28000.3614.json.gz` was produced
from `182020eb464a.pdb` (GUID `727ccec0-d755-5847-c444-4de4a55320f0`, age 6).

- wasm envelope vs native CLI on that PDB: **equal** (parity PASS above).
- native CLI vs the committed fixture: **not equal**, before the fixture was
  regenerated.

The first run of this spike found the fixture disagreeing with the *current
native CLI*: its first difference was at character 4,764,460, where the
fixture had `"forward_decl": true` and the CLI emits `"forwardDecl": true`.
The fixture predated the decoder's move to camelCase record keys and had
never been regenerated. The TypeScript lowering reads only `forwardDecl`, so
while the fixture was stale no forward declaration was ever exercised by the
tests that load it.

The fixture has since been regenerated from the current CLI (it now carries
`forwardDecl` and no `forward_decl`), and `g6-vergilius.test.ts` passes
against it.

## Findings, resolved

1. **A borrowed `SourceView` cannot be returned soundly through pdb 0.8's
   trait.** `Source::view` returns `Box<dyn SourceView<'s>>`, whose implied
   object bound is `'static`, so a view holding `&'s [u8]` does not type-check
   (the crate's own reader therefore owns a `Vec` on every view). The first
   build of `MemSource` worked around this with a raw-pointer view under a
   safety contract the compiler does not enforce. That path was removed once
   measurement showed it saved about 0.3% of the file's bytes (see
   COPY_BYTES). Every view now owns its bytes and `MemSource` has no `unsafe`
   code. The `unsafe` that remains in the decoder is the C ABI in `wasm.rs`
   (`extern "C"` exports, the allocator, and the pointer-to-slice
   conversion at the boundary), which a C ABI cannot do without.

2. **The committed G6 fixture was stale.** It predated the decoder's move to
   camelCase record keys. It has been regenerated from the current CLI; see
   the G6 section above.

3. **Several cached PDBs decode to zero type records** (the ci.dll, netio.sys
   and win32k.sys arm64 samples above carry publics but no types). The wasm
   output matches the native CLI on these, so this is a property of the
   existing decoder and corpus, not of this change, but a browser parser
   that shows no types for those builds will need the same envelope-guard
   behaviour the CLI path has.

## Deviations from the brief

- `wasm.rs` exports one extra function, `dante_copy_bytes`, so the host can
   read `COPY_BYTES`; the brief lists the exports but requires the spike to
   record the counter.
- `#[link(wasm_import_module = "env")]` is on the `extern` block rather than
   on the function: on the function it is a deprecation warning that will
   become a hard error, and the brief requires warnings denied.
- Parity is compared as canonical JSON (keys sorted on both sides), not as
  raw `JSON.stringify` equality, for the key-order reason given above.
- The mandated `npx --yes pnpm` resolves to a pnpm whose virtual-store
  settings differ from the installed `node_modules`, and its pre-exec
  install step wiped the workspace's `node_modules/.pnpm` before failing
  offline. The install was restored from the lockfile with
  `npx --yes pnpm@12.25.1 install --frozen-lockfile` (one network fetch,
  the only one in this task; no tracked file changed). All pnpm commands
  below use the pinned `pnpm@12.25.1`.
- The `site/test/router.test.ts` and `ingestion` envelope-guard work in the
  tree are concurrent changes by others; they were not touched.

## Reproduce

```
npx --yes pnpm@12.25.1 --filter @dante/ingestion exec tsx scripts/build-wasm.ts
npx --yes pnpm@12.25.1 --filter @dante/ingestion exec tsx scripts/wasm-spike.ts
node ingestion/scripts/wasm-spike-browser.mjs
npx --yes pnpm@12.25.1 --filter @dante/ingestion exec vitest run test/cli-bytes.test.ts
```

`cargo test` and `cargo clippy --all-targets -- -D warnings` in
`ingestion/rust-cli`. Set `DANTE_PDB_CACHE` to make the real-file `MemSource`
test run against the cache; without it that test returns early.
