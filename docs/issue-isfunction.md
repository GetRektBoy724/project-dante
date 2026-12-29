# DRAFT — do not file without user approval

## Title

`isFunction` is `false` for every public symbol on the largest corpus PDB

## Observed behaviour

During the v2 in-browser PDB parser design review, a check on the largest
cached PDB (`abf685432502.pdb`, 12,972,032 bytes, `ntoskrnl.exe` x64
10.0.22621.3672) reported every public symbol with `isFunction: false`
(44,486 of 44,486). Names in that file include obvious kernel routines
(`VerifierKeAcquireInStackQueuedSpinLockAtDpcLevel`,
`FsRtlIncrementCcFastReadNoWait`), so an all-data result would be a real
decoder defect.

## Reproduction

```powershell
# from repo root, with data/pdb-cache populated
$cli = ".\ingestion\rust-cli\target\release\dante-pdb.exe"
$pdb = ".\data\pdb-cache\abf685432502.pdb"
$env = & $cli $pdb | ConvertFrom-Json
($env.publics | Where-Object { $_.isFunction -eq $true }).Count
($env.publics | Where-Object { $_.isFunction -eq $false }).Count
```

Expected if the defect is real: `0` functions out of 44,486 publics.

## Verification status

The reported all-false result **did not reproduce** on the current tree. The
original check filtered on `is_function` (the Rust field name) while the CLI
serializes the JSON key as `isFunction` via `#[serde(rename = "isFunction")]`,
so the predicate counted zero. Running the reproduction above with the
current `dante-pdb` gives `28195` `isFunction: true` and `16291` `false`
(`44486` total). A scan of all 3,276 stored dumps found no build with publics
and zero `isFunction: true` symbols.

A related latent issue is still worth tracking: `shared/src/schema/records.ts`
defines `PublicSymbol` without an `isFunction` field (and types `section` as
`string` while the CLI emits a `u16`). `PdbEnvelope.parse()` would strip
`isFunction`, after which `ingestion/src/storage/dump.ts` falls back to
`?? false` for every symbol. The ingest path currently uses `JSON.parse`
directly and is unaffected, but any future schema-validated path would turn
all flags false.

## Impact

If a future decoder or schema path marks every public symbol as data, the
site's symbol view, API `isFunction` field, and any function/data filtering
degrade silently. Downstream consumers cannot distinguish code from data.

## Scope note

This is surfaced, not fixed, in v2. It is out of scope for the in-browser PDB
parser work, and no issue has been filed yet (draft only, pending user
approval).
