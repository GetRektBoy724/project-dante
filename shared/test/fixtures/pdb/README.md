# Committed PDB fixtures

Real Microsoft PDBs from the public Microsoft symbol server
(`https://msdl.microsoft.com/download/symbols/`), fetched by
`ingestion/scripts/ingest-binary.ts` by PE SHA-256. The cache name of a PDB
is the first 12 hex characters of its PE's SHA-256.

They are committed on purpose, including the large ones: the WASM decoder
(`site/public/wasm/dante-pdb.wasm`, built from `ingestion/rust-cli`) must
prove, on every machine and in CI, that it decodes exactly what the native
CLI decoded when it built the corpus. `data/pdb-cache` is local-only and
gitignored, so without these files the gates in
`ingestion/test/wasm-*.test.ts` would silently skip on a fresh clone. The
bigger the fixture, the more decoder paths it reaches, which is why the
largest cached PDBs are the ones kept. Only this directory is un-ignored
(`!shared/test/fixtures/pdb/*.pdb` in the root `.gitignore`); every other
`*.pdb` stays ignored.

| File | Binary | Arch | Build | PDB GUID | Age | Records | Publics | Bytes |
|---|---|---|---|---|---:|---:|---:|---:|
| `abf685432502.pdb` | ntoskrnl.exe | x64 | 10.0.22621.3672 | bc9e6755-4b22-8f3e-5c46-b0d1622b6e32 | 5 | 11,004 | 44,486 | 12,972,032 |
| `2e2078551e5e.pdb` | ntoskrnl.exe | arm64 | 10.0.22000.527 | 30317073-d1ce-05ef-1d27-7e86be07dc81 | 5 | 10,593 | 40,470 | 12,718,080 |
| `182020eb464a.pdb` | ntoskrnl.exe | x64 | 10.0.28000.3614 | 727ccec0-d755-5847-c444-4de4a55320f0 | 6 | 12,533 | 52,217 | 11,915,264 |
| `03459a542f8a.pdb` | fltmgr.sys | arm64 | 10.0.16299.192 | 2a7bc88c-dcb6-2516-5792-1703f3db57bb | 2 | 2,155 | 1,740 | 568,320 |
| `ddcf616cc7fc.pdb` | ci.dll | x64 | 10.0.15063.877 | 7df48495-5db1-b702-23e2-ed04b552f024 | 3 | 0 | 1,268 | 265,216 |

Why each one is here:

- `abf685432502.pdb`: the largest PDB in the cache (ntoskrnl x64).
- `2e2078551e5e.pdb`: the largest ntoskrnl arm64 PDB in the cache.
- `182020eb464a.pdb`: carries the identity of the G6 golden build
  (10.0.28000.3614, `real-envelope-10.0.28000.3614.json.gz`), so the G6
  renderer gate can be re-run over a WASM-produced envelope.
- `03459a542f8a.pdb`: the smallest type-bearing PDB in the cache.
- `ddcf616cc7fc.pdb`: the smallest PDB in the cache, and symbols-only
  (zero type records).

Beside each PDB is `<stem>.json.gz`: the gzip of the native CLI's stdout
for that file, produced with
`ingestion/rust-cli/target/release/dante-pdb.exe <pdb>`. It is the
regression oracle for `wasm-parity.test.ts` and `wasm-unknown.test.ts`.
Regenerate only after a deliberate decoder-semantics change, together with
`ingestion/test/fixtures/cli-hashes.json`.
