# Vendored Java Reference Tree

This is the Vergilius Project reference implementation, vendored **untouched**.

- **Origin repo**: https://github.com/VergiliusProject/vergilius-project
  (upstream) / https://github.com/GetRektBoy724/vergilius-project (fork the
  API work was developed on)
- **Origin commit**: `813f33da234a59aa47c42a89965abcb1cb4d429a` — see below for
  the exact hash.
- **What it is here for**: the golden-fixture exporter and the
  semantics-of-record. FieldBuilder.java defines the renderer's emission
  rules (including its quirks); TypeTreeBuilder/TypeDiffer/TimelineDiffer
  define the tree model and diff semantics the TypeScript ports transcribe.

## Rules

1. **Read-only by default.** The only permitted change inside `java/` is the
   one-time fixture exporter (its own commit, test-scope only).
2. Its tests MUST keep passing: `./gradlew test` (112 tests, H2 — no MySQL
   needed).
3. Fixtures flow ONE WAY: Java exports → `shared/test/fixtures/` → the
   TypeScript implementation under test. Never the reverse.

## Origin commit

```
813f33da234a59aa47c42a89965abcb1cb4d429a
docs(site): API documentation page linked from the footer
```

This commit is the tip of the API work (17 commits: the /api/v1 surface,
walker, diff/timeline engines, dump generator, golden corpus extension).
