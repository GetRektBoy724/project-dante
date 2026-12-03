# Java fixture exporter

`FixtureExporterTest.java` regenerates `shared/test/fixtures/` from the
Vergilius reference tree. It lives here, outside `java/`, because `java/` is a
git submodule pinned to upstream and is never modified.

It is not part of CI: its output is committed, and fixtures flow one way —
Java → fixtures → the TypeScript implementation under test, never back.

## Regenerating

```bash
cp scripts/java-fixture-exporter/FixtureExporterTest.java \
   java/src/test/java/com/vergiliusproject/

cd java && ./gradlew test --tests '*FixtureExporterTest'
git checkout -- java            # leave the submodule untouched
```

The exporter writes `synthetic-decoder/` and `flat-renderer/` under
`shared/test/fixtures/`. Review the diff before committing it; a change there
means either the reference moved or the renderer regressed, and the two need
telling apart.

The submodule must be checked out at the pinned commit
(`813f33da234a59aa47c42a89965abcb1cb4d429a`) for the output to be comparable.
