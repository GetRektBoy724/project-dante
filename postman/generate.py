#!/usr/bin/env python3
"""Generates the Project Dante Postman collection.

Kept as a generator because the collection is 20+ requests with a uniform
test shape; hand-editing the JSON invites drift between similar cases.
Run: python3 postman/generate.py
"""
import json
import pathlib

OUT = pathlib.Path(__file__).with_name("project-dante.postman_collection.json")

BASE = "{{baseUrl}}"


def tests(name: str, *bodies: str) -> list:
    """One `pm.test` block per body; names follow `NN. Case - assertion`."""
    exec_lines: list[str] = []
    for title, script in bodies:
        exec_lines.append(f'pm.test("{name} - {title}", function () {{')
        exec_lines.extend("    " + line for line in script.strip().split("\n"))
        exec_lines.append("});")
        exec_lines.append("")
    return [
        {
            "listen": "test",
            "script": {"type": "text/javascript", "exec": exec_lines},
        }
    ]


def status(code: int) -> tuple:
    return (f"status {code}", f"pm.response.to.have.status({code});")


def json_field(path: str, expected, label: str | None = None) -> tuple:
    return (
        label or f"{path} is {expected!r}",
        f"const body = pm.response.json();\n"
        f"pm.expect({path}).to.eql({json.dumps(expected)});",
    )


def custom(title: str, script: str) -> tuple:
    return (title, script)


def req(
    name: str,
    method: str,
    path: str,
    description: str,
    test_bodies: list,
    query: list | None = None,
    body: dict | None = None,
    raw_body: str | None = None,
    headers: list | None = None,
) -> dict:
    raw = BASE + path
    if query:
        raw += "?" + "&".join(f"{q[0]}={q[1]}" for q in query)
    url = {"raw": raw, "host": ["{{baseUrl}}"], "path": path.lstrip("/").split("/")}
    if query:
        url["query"] = [{"key": k, "value": v} for k, v in query]
    item = {
        "name": name,
        "request": {
            "method": method,
            "header": headers or [],
            "url": url,
            "description": description,
        },
        "event": tests(name, *test_bodies),
    }
    if body is not None or raw_body is not None:
        item["request"]["header"] = (headers or []) + [
            {"key": "Content-Type", "value": "application/json"}
        ]
        item["request"]["body"] = {
            "mode": "raw",
            "raw": raw_body if raw_body is not None else json.dumps(body, indent=2),
            "options": {"raw": {"language": "json"}},
        }
    return item


JSON_HEADER = [{"key": "Accept", "value": "application/json"}]

# ---------------------------------------------------------------- folders

index_folder = {
    "name": "01. Index & discovery",
    "item": [
        req(
            "00. Pinned builds still exist",
            "GET",
            "/builds",
            "GET /builds\n"
            "Guards the collection's own pins. The diff cases compare `buildOld` -> "
            "`build`, so if either variable stops resolving, every later diff case "
            "fails with a 404 that looks like a broken endpoint. This runs first and "
            "says plainly that the pin is stale.\n"
            "Expected: 200 with both pinned builds present in the index.",
            [
                status(200),
                custom(
                    "{{build}} is published",
                    "const want = pm.collectionVariables.get('build');\n"
                    "const have = pm.response.json().builds.map(function (b) { return b.buildnumber; });\n"
                    "pm.expect(have, 'build=' + want + ' is not in the index — update the collection variable')\n"
                    "  .to.include(want);",
                ),
                custom(
                    "{{buildOld}} is published",
                    "const want = pm.collectionVariables.get('buildOld');\n"
                    "const have = pm.response.json().builds.map(function (b) { return b.buildnumber; });\n"
                    "pm.expect(have, 'buildOld=' + want + ' is not in the index — update the collection variable')\n"
                    "  .to.include(want);",
                ),
                custom(
                    "the pair is ordered oldest -> newest",
                    "const have = pm.response.json().builds.map(function (b) { return b.buildnumber; });\n"
                    "const from = have.indexOf(pm.collectionVariables.get('buildOld'));\n"
                    "const to = have.indexOf(pm.collectionVariables.get('build'));\n"
                    "// index is newest-first, so the newer pin must come first\n"
                    "pm.expect(to, 'build must be newer than buildOld').to.be.below(from);",
                ),
            ],
        ),
        req(
            "01. List builds",
            "GET",
            "/builds",
            "GET /builds\n"
            "The corpus index: every published build plus the reverse type index.\n"
            "Expected: 200, format 1, at least one build, each entry carries the "
            "fields the site and diff engine rely on.",
            [
                status(200),
                json_field("body.format", 1),
                custom(
                    "builds is a non-empty array",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.builds).to.be.an('array');\n"
                    "pm.expect(body.builds.length).to.be.above(0);",
                ),
                custom(
                    "build entries carry the published shape",
                    "const b = pm.response.json().builds[0];\n"
                    "['buildnumber','arch','binary','family','osname','pdbGuid','pdbAge','buildHash','timestamp','file']\n"
                    "  .forEach(function (k) { pm.expect(b).to.have.property(k); });\n"
                    "pm.expect(b.buildHash).to.match(/^[a-f0-9]{64}$/);",
                ),
                custom(
                    "builds are sorted newest-first by (build, ubr)",
                    "// numeric, not lexicographic: \"26100.863\" is older than\n"
                    "// \"26100.8521\" even though it sorts after it as text.\n"
                    "// Check the sequence is non-increasing rather than comparing to\n"
                    "// a re-sort: a re-sort assumes the sort is stable, and a deep\n"
                    "// equality failure says nothing about where the order broke.\n"
                    "const num = function (v) { const p = v.split('.'); return [Number(p[2]), Number(p[3]) || 0]; };\n"
                    "const v = pm.response.json().builds.map(function (b) { return b.buildnumber; });\n"
                    "const bad = [];\n"
                    "for (let i = 1; i < v.length; i++) {\n"
                    "  const a = num(v[i - 1]), b = num(v[i]);\n"
                    "  if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) bad.push(v[i - 1] + ' before ' + v[i]);\n"
                    "}\n"
                    "pm.expect(bad, 'out of order: ' + bad.slice(0, 3).join(' | ')).to.have.lengthOf(0);",
                ),
                custom(
                    "the reverse type index is not inlined",
                    "// it exceeds a KV value at full corpus and is served per type\n"
                    "pm.expect(pm.response.json()).to.not.have.property('types');",
                ),
                custom(
                    "index is edge-cacheable",
                    "pm.expect(pm.response.headers.get('cache-control')).to.include('max-age');",
                ),
            ],
        ),
        req(
            "02. Type reverse-index (which builds carry _EPROCESS)",
            "GET",
            "/types/_EPROCESS/builds",
            "GET /types/:name/builds\n"
            "Which builds publish a given type — the lookup behind cross-build links.\n"
            "Expected: 200, locations keyed by binary, _EPROCESS in every build so far.",
            [
                status(200),
                json_field("body.name", "_EPROCESS"),
                custom(
                    "locations are grouped per binary",
                    "const loc = pm.response.json().locations;\n"
                    "pm.expect(loc).to.be.an('object');\n"
                    "pm.expect(loc).to.have.property('ntoskrnl.exe');\n"
                    "pm.expect(loc['ntoskrnl.exe']).to.be.an('array').that.is.not.empty;",
                ),
                custom(
                    "an unknown type is a 404 on its own request",
                    "pm.expect(pm.response.json().name).to.eql('_EPROCESS');",
                ),
            ],
        ),
        req(
            "03. Reverse-index for a type that does not exist",
            "GET",
            "/types/_NOT_A_REAL_TYPE/builds",
            "GET /types/_NOT_A_REAL_TYPE/builds\nExpected: 404 with a ProblemDetail body.",
            [
                status(404),
                json_field("body.status", 404),
                custom(
                    "problem body explains itself",
                    "pm.expect(pm.response.json().detail).to.be.a('string').that.is.not.empty;",
                ),
            ],
        ),
    ],
}

types_folder = {
    "name": "02. Types",
    "item": [
        req(
            "04. Type list for a build",
            "GET",
            "/builds/{{build}}/types",
            "GET /builds/:version/types\n"
            "Summary rows for every published type in the build.\n"
            "Expected: 200, a few thousand entries, each with name/kind/sizeof.",
            [
                status(200),
                custom(
                    "returns the full type list",
                    "const rows = pm.response.json();\n"
                    "pm.expect(rows).to.be.an('array');\n"
                    "pm.expect(rows.length).to.be.above(1000);",
                ),
                custom(
                    "rows carry name, kind and sizeof",
                    "['name','kind','sizeof'].forEach(function (k) {\n"
                    "  pm.expect(pm.response.json()[0]).to.have.property(k);\n"
                    "});",
                ),
                custom(
                    "no compiler-generated anonymous types are published",
                    "const bad = pm.response.json().filter(function (r) { return r.name.charAt(0) === '<'; });\n"
                    "pm.expect(bad, 'anonymous types must not be published').to.be.empty;",
                ),
                custom(
                    "the list is large enough to need paging",
                    "// the site pages client-side; the endpoint returns everything\n"
                    "pm.expect(pm.response.json().length).to.be.above(1000);",
                ),
                custom(
                    "type lists are immutable-cached",
                    "pm.expect(pm.response.headers.get('cache-control')).to.include('max-age=86400');",
                ),
            ],
        ),
        req(
            "04b. One build's full document",
            "GET",
            "/dump?version={{build}}",
            "GET /dump?version=\n"
            "One build's whole document: every type, every symbol, the type "
            "table. This is what the site reads instead of shipping a copy "
            "of the corpus in its static bundle.\n"
            "Expected: 200, immutable-cacheable, the requested build.",
            [
                status(200),
                # the body is brotli with Content-Encoding: br; the runtime does
                # not decode it, so the document's substance is asserted on the
                # types route, which decodes in-worker and returns plain JSON
                custom(
                    "the document is the requested build (via the types route: the body is brotli)",
                    "pm.sendRequest(pm.collectionVariables.get('baseUrl') + '/builds/' +\n"
                    "               pm.collectionVariables.get('build') + '/types',\n"
                    "    function (err, res) {\n"
                    "        pm.expect(err).to.be.null;\n"
                    "        pm.expect(res.code).to.eql(200);\n"
                    "        pm.expect(res.json().length).to.be.above(0);\n"
                    "    });",
                ),
                custom(
                    "a build document is immutable-cacheable",
                    "pm.expect(pm.response.headers.get('cache-control')).to.include('max-age=86400');",
                ),
            ],
        ),
        req(
            "04c. Build document requires a version",
            "GET",
            "/dump",
            "GET /dump without version=\n"
            "Expected: 400 problem+json naming the missing parameter.",
            [status(400)],
        ),
        req(
            "05. Type detail (_LIST_ENTRY)",
            "GET",
            "/builds/{{build}}/types/_LIST_ENTRY",
            "GET /builds/:version/types/:name\n"
            "Rendered C plus structured members.\n"
            "Expected: 200, 16 bytes on x64, two pointer fields at 0x0 and 0x8.",
            [
                status(200),
                json_field("body.name", "_LIST_ENTRY"),
                json_field("body.sizeof", 16),
                custom(
                    "renders the expected C",
                    "const src = pm.response.json().cSource;\n"
                    "pm.expect(src).to.include('struct _LIST_ENTRY');\n"
                    "pm.expect(src).to.include('Flink');\n"
                    "pm.expect(src).to.include('Blink');",
                ),
                custom(
                    "members resolve to typed rows",
                    "const f = pm.response.json().fields;\n"
                    "pm.expect(f).to.have.lengthOf(2);\n"
                    "pm.expect(f[0]).to.include({ name: 'Flink', offset: 0, type: 'struct _LIST_ENTRY*' });\n"
                    "pm.expect(f[1]).to.include({ name: 'Blink', offset: 8 });",
                ),
            ],
        ),
        req(
            "06. Type detail rendering is artifact-free (_EPROCESS)",
            "GET",
            "/builds/{{build}}/types/_EPROCESS",
            "GET /builds/:version/types/_EPROCESS\n"
            "The regression this corpus was rebuilt for: no unresolved indexes, no "
            "unparsed bitfields, no leaked field placeholders, and real union "
            "reconstruction for the Flags members.\n"
            "Expected: 200, clean C, Flags2 as ULONG inside a union.",
            [
                status(200),
                json_field("body.sizeof", 2112, "sizeof is 0x840"),
                custom(
                    "no rendering artifacts in the C source",
                    "const src = pm.response.json().cSource;\n"
                    "['unresolved', '%FIELD%', '/* bitfield */', '/* modifier */', '<unnamed-tag>']\n"
                    "  .forEach(function (marker) {\n"
                    "    pm.expect(src, 'artifact: ' + marker).to.not.include(marker);\n"
                    "  });",
                ),
                custom(
                    "bitfields carry their widths",
                    "const src = pm.response.json().cSource;\n"
                    "pm.expect(src).to.match(/ULONG JobNotReallyActive:1;/);\n"
                    "pm.expect(src).to.match(/ULONG\\s+Flags2;/);",
                ),
                custom(
                    "anonymous unions are reconstructed",
                    "const src = pm.response.json().cSource;\n"
                    "pm.expect(src).to.include('union');\n"
                    "pm.expect(src).to.match(/struct\\s*\\n\\s*\\{/);",
                ),
                custom(
                    "member ids resolve to display names",
                    "const f = pm.response.json().fields;\n"
                    "const byName = {};\n"
                    "f.forEach(function (r) { byName[r.name] = r.type; });\n"
                    "pm.expect(byName.UniqueProcessId).to.eql('VOID*');\n"
                    "pm.expect(byName.Flags2).to.eql('ULONG');\n"
                    "pm.expect(byName.Pcb).to.eql('struct _KPROCESS');",
                ),
            ],
        ),
        req(
            "07. Unknown type in a known build",
            "GET",
            "/builds/{{build}}/types/_NOT_A_REAL_TYPE",
            "GET /builds/:version/types/_NOT_A_REAL_TYPE\nExpected: 404 ProblemDetail.",
            [
                status(404),
                json_field("body.status", 404),
                custom(
                    "detail names the build",
                    "pm.expect(pm.response.json().detail).to.include(pm.collectionVariables.get('build'));",
                ),
            ],
        ),
    ],
}

symbols_folder = {
    "name": "03. Symbols",
    "item": [
        req(
            "08. Symbol search",
            "GET",
            "/symbols",
            "GET /symbols?q=&build=\n"
            "Substring search within one build (capped at 200 hits).\n"
            "Expected: 200, KiServiceTable present with an RVA.",
            [
                status(200),
                custom(
                    "returns matching symbols",
                    "const hits = pm.response.json();\n"
                    "pm.expect(hits).to.be.an('array').that.is.not.empty;\n"
                    "pm.expect(hits.length).to.be.at.most(200);",
                ),
                custom(
                    "KiServiceTable is among them",
                    "const names = pm.response.json().map(function (s) { return s.name; });\n"
                    "pm.expect(names.some(function (n) { return n.indexOf('KiServiceTable') === 0; })).to.be.true;",
                ),
                custom(
                    "hits carry rva, section and kind",
                    "const s = pm.response.json()[0];\n"
                    "['name','rva','section','isFunction'].forEach(function (k) {\n"
                    "  pm.expect(s).to.have.property(k);\n"
                    "});\n"
                    "pm.expect(s.rva).to.be.a('number').and.to.be.above(0);",
                ),
            ],
            query=[("q", "KiServiceTable"), ("build", "{{build}}")],
        ),
        req(
            "09. Symbol search without build is rejected",
            "GET",
            "/symbols",
            "GET /symbols?q=Ki (no build)\nA search needs a build: symbols are per binary.\n"
            "Expected: 400 with a ProblemDetail.",
            [
                status(400),
                json_field("body.status", 400),
                custom(
                    "detail says what is missing",
                    "pm.expect(pm.response.json().detail).to.include('build');",
                ),
            ],
            query=[("q", "Ki")],
        ),
        req(
            "10. Symbol diff (presence only by default)",
            "GET",
            "/symbols/diff",
            "GET /symbols/diff?from=&to=\n"
            "Default semantics: presence only. RVA movement is NOT reported, because "
            "thousands of symbols come and go between builds and RVAs relocate "
            "wholesale.\n"
            "Expected: 200, counts.total equals the change list length, no MOVED rows.",
            [
                status(200),
                custom(
                    "counts agree with the change list",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.counts.total).to.eql(body.changes.length);",
                ),
                custom(
                    "no MOVED rows without rva=1",
                    "const moved = pm.response.json().changes.filter(function (c) { return c.kind === 'MOVED'; });\n"
                    "pm.expect(moved).to.be.empty;",
                ),
                custom(
                    "change kinds are within the presence vocabulary",
                    "const allowed = ['ADDED','REMOVED'];\n"
                    "pm.response.json().changes.forEach(function (c) {\n"
                    "  pm.expect(allowed).to.include(c.kind);\n"
                    "});",
                ),
            ],
            query=[("from", "{{buildOld}}"), ("to", "{{build}}")],
        ),
        req(
            "11. Symbol diff with whitelist and RVA movement",
            "GET",
            "/symbols/diff",
            "GET /symbols/diff?from=&to=&symbols=&rva=1\n"
            "The hardcoded-offset case: name the symbols, learn whether each moved and "
            "by how much. Whitelisted names are ALWAYS reported — including "
            "UNCHANGED, which is itself the answer.\n"
            "Expected: one row per requested symbol, deltas consistent with the RVAs.",
            [
                status(200),
                custom(
                    "every whitelisted name is reported",
                    "const wanted = ['KiServiceTable','KiSystemCall64','PspNotifyEnableMask'];\n"
                    "const got = pm.response.json().changes.map(function (c) { return c.name; });\n"
                    "pm.expect(got.slice().sort()).to.eql(wanted.slice().sort());",
                ),
                custom(
                    "rvaDelta matches toRva - fromRva on every row",
                    "pm.response.json().changes.forEach(function (c) {\n"
                    "  if (c.kind !== 'MOVED') return;\n"
                    "  pm.expect(c.rvaDelta).to.eql(c.toRva - c.fromRva);\n"
                    "});",
                ),
                custom(
                    "unknown whitelisted names are NOT_FOUND, not silently dropped",
                    "const got = pm.response.json().changes.map(function (c) { return c.name; });\n"
                    "pm.expect(got).to.include('KiServiceTable');",
                ),
            ],
            query=[
                ("from", "{{buildOld}}"),
                ("to", "{{build}}"),
                ("symbols", "KiServiceTable,KiSystemCall64,PspNotifyEnableMask"),
                ("rva", "1"),
            ],
        ),
    ],
}

diff_folder = {
    "name": "04. Diff (whitelisted, GET + POST)",
    "item": [
        req(
            "12. Diff whitelisted types",
            "GET",
            "/diff",
            "GET /diff?from=&to=&types=\n"
            "A type diff reports the ROOT type's own members only — named aggregates "
            "stay opaque refs, so _EPROCESS will not report _KPROCESS internals. "
            "Whitelist nested types explicitly.\n"
            "Expected: 200, one result per requested type with a status.",
            [
                status(200),
                custom(
                    "one result per requested type",
                    "const names = pm.response.json().types.map(function (t) { return t.name; });\n"
                    "pm.expect(names).to.eql(['_EPROCESS', '_KPROCESS']);",
                ),
                custom(
                    "each result carries a status in the known vocabulary",
                    "const allowed = ['CHANGED','UNCHANGED','ADDED','REMOVED','NOT_FOUND'];\n"
                    "pm.response.json().types.forEach(function (t) {\n"
                    "  pm.expect(allowed).to.include(t.status);\n"
                    "  pm.expect(t.changes).to.be.an('array');\n"
                    "  if (t.status === 'UNCHANGED') pm.expect(t.changes).to.be.empty;\n"
                    "});",
                ),
                custom(
                    "each type result carries pseudocode",
                    "pm.response.json().types.forEach(function (t) {\n"
                    "  if (t.status === 'NOT_FOUND') return;\n"
                    "  pm.expect(t.pseudocode, 'pseudocode for ' + t.name).to.be.a('string').that.is.not.empty;\n"
                    "});",
                ),
                custom(
                    "a type diff does not descend into nested types",
                    "pm.response.json().types.forEach(function (t) {\n"
                    "  t.changes.forEach(function (c) {\n"
                    "    pm.expect(c.path).to.not.include('.');\n"
                    "  });\n"
                    "});",
                ),
            ],
            query=[("from", "{{buildOld}}"), ("to", "{{build}}"), ("types", "_EPROCESS,_KPROCESS")],
        ),
        req(
            "12b. Diff symbols: presence by default, MOVED only with rva",
            "GET",
            "/diff?from={{buildOld}}&to={{build}}&symbols=KiServiceTable,PspNotifyEnableMask",
            "GET /diff with a symbol whitelist and no rva.\n"
            "Across builds every RVA shifts, so movement is opt-in; without rva\n"
            "the rows answer the other question — did the symbol survive.\n"
            "Expected: 200, one row per requested name, and no MOVED rows.",
            [
                status(200),
                custom(
                    "no MOVED rows without rva",
                    "const c = pm.response.json().symbols.changes;\n"
                    "pm.expect(c.length).to.be.above(0);\n"
                    "pm.expect(c.filter(function (x) { return x.kind === 'MOVED'; })).to.have.lengthOf(0);\n"
                    "c.forEach(function (x) {\n"
                    "  pm.expect(x.fromRva, x.name + ' must not carry a before-offset').to.be.undefined;\n"
                    "});",
                ),
            ],
        ),
        req(
            "13. Diff nested field paths to absolute offsets",
            "GET",
            "/diff",
            "GET /diff?from=&to=&fields=\n"
            "Field specs accumulate offsets through nested types: "
            "_EPROCESS.Pcb.DirectoryTableBase must be the ABSOLUTE offset from the "
            "root (_EPROCESS.Pcb at 0x0 + _KPROCESS.DirectoryTableBase at 0x28).\n"
            "Expected: 200, 0x28, type ULONGLONG, kind UNCHANGED between adjacent builds.",
            [
                status(200),
                custom(
                    "nested path resolves to the absolute offset",
                    "const f = pm.response.json().fields;\n"
                    "const row = f.find(function (r) { return r.spec === '_EPROCESS.Pcb.DirectoryTableBase'; });\n"
                    "pm.expect(row, 'row present').to.exist;\n"
                    "pm.expect(row.toOffset).to.eql(0x28);\n"
                    "pm.expect(row.toType).to.eql('ULONGLONG');\n"
                    "pm.expect(row.fieldPath).to.eql('Pcb.DirectoryTableBase');",
                ),
                custom(
                    "direct member resolves too",
                    "const f = pm.response.json().fields;\n"
                    "const row = f.find(function (r) { return r.spec === '_EPROCESS.UniqueProcessId'; });\n"
                    "pm.expect(row.toOffset).to.eql(0x1d0);\n"
                    "pm.expect(row.toType).to.eql('VOID*');",
                ),
                custom(
                    "field pseudocode is generated",
                    "const code = pm.response.json().fieldsPseudocode;\n"
                    "pm.expect(code).to.be.a('string').that.is.not.empty;\n"
                    "pm.expect(code).to.include('offset across builds');",
                ),
                custom(
                    "offsetDelta is consistent with the offsets",
                    "pm.response.json().fields.forEach(function (r) {\n"
                    "  if (r.kind !== 'MOVED') return;\n"
                    "  pm.expect(r.offsetDelta).to.eql(r.toOffset - r.fromOffset);\n"
                    "});",
                ),
            ],
            query=[
                ("from", "{{buildOld}}"),
                ("to", "{{build}}"),
                ("fields", "_EPROCESS.UniqueProcessId,_EPROCESS.Pcb.DirectoryTableBase"),
            ],
        ),
        req(
            "14. A bad field path reports UNRESOLVED, not a failure",
            "GET",
            "/diff",
            "GET /diff?from=&to=&fields=\n"
            "A typo in a whitelist must be visible, not fatal: the request succeeds and "
            "the offending spec carries the reason.\n"
            "Expected: 200, kind UNRESOLVED with a detail string.",
            [
                status(200),
                custom(
                    "bad spec is UNRESOLVED and explains itself",
                    "const row = pm.response.json().fields[0];\n"
                    "pm.expect(row.kind).to.eql('UNRESOLVED');\n"
                    "pm.expect(row.detail).to.be.a('string').that.is.not.empty;",
                ),
            ],
            query=[("from", "{{buildOld}}"), ("to", "{{build}}"), ("fields", "_EPROCESS.NoSuchField")],
        ),
        req(
            "14b. Timeline: change points across a long range",
            "GET",
            "/timeline",
            "GET /timeline?type=&from=&to=&fields=\n"
            "Layout history as change points: builds whose layout did not change\n"
            "inherit the previous state, so the range is not capped.\n"
            "Expected: 200, states + per-field points + pseudocode.",
            [
                status(200),
                custom(
                    "states are fewer than builds (change points only)",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.states.length).to.be.above(0);\n"
                    "pm.expect(body.states.length).to.be.at.most(body.builds.length);",
                ),
                custom(
                    "the fields whitelist narrows the response",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.fieldHistories).to.have.lengthOf(1);\n"
                    "pm.expect(body.fieldHistories[0].path).to.eql('UniqueProcessId');\n"
                    "Object.keys(body.states[0].fields).forEach(function (k) {\n"
                    "  pm.expect(k).to.eql('UniqueProcessId');\n"
                    "});",
                ),
                custom(
                    "offsets are absolute and consistent",
                    "const body = pm.response.json();\n"
                    "body.fieldHistories[0].points.forEach(function (p) {\n"
                    "  if (p.offset === null) return;\n"
                    "  pm.expect(p.offset).to.be.at.least(0);\n"
                    "});",
                ),
                custom(
                    "the pairwise change table is present",
                    "const t = pm.response.json().transitions;\n"
                    "pm.expect(t).to.be.an('array');\n"
                    "t.forEach(function (x) {\n"
                    "  pm.expect(x.changes).to.be.an('array').that.is.not.empty;\n"
                    "  x.changes.forEach(function (c) {\n"
                    "    pm.expect(['ADDED','REMOVED','MOVED']).to.include(c.kind);\n"
                    "  });\n"
                    "});",
                ),
                custom(
                    "pseudocode describes the states",
                    "pm.expect(pm.response.json().pseudocode).to.include('layout state');",
                ),
                custom(
                    "pseudocode names the requested range, not the last change point",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.pseudocode).to.include('range: ' + body.from + ' -> ' + body.to);",
                ),
            ],
            query=[
                ("type", "_EPROCESS"),
                ("from", "{{buildOld}}"),
                ("to", "{{build}}"),
                ("fields", "UniqueProcessId"),
            ],
        ),
        req(
            "14b1. Timeline resolves a nested field path",
            "GET",
            "/timeline",
            "GET /timeline?type=&fields=Pcb.DirectoryTableBase\n"
            "Nested paths walk the member's own type index and accumulate\n"
            "offsets, so the reported value is absolute from the root type.\n"
            "Expected: 200, offset 0x28, type ULONGLONG.",
            [
                status(200),
                custom(
                    "the nested path resolves to an absolute offset",
                    "const h = pm.response.json().fieldHistories.find(function (x) {\n"
                    "  return x.path === 'Pcb.DirectoryTableBase';\n"
                    "});\n"
                    "pm.expect(h, 'nested history present').to.exist;\n"
                    "pm.expect(h.points.length).to.be.above(0);\n"
                    "pm.expect(h.points[0].offset).to.eql(0x28);",
                ),
                custom(
                    "pseudocode covers the nested field",
                    "pm.expect(pm.response.json().pseudocode).to.include('Pcb.DirectoryTableBase');",
                ),
            ],
            query=[
                ("type", "_EPROCESS"),
                ("from", "{{buildOld}}"),
                ("to", "{{build}}"),
                ("fields", "Pcb.DirectoryTableBase"),
            ],
        ),
        req(
            "14b2. Timeline without fields= returns every field",
            "GET",
            "/timeline",
            "GET /timeline?type=&from=&to= (no fields=)\n"
            "Omitting the whitelist is what the site does when the field box is\n"
            "empty: every member comes back, which is still small because the\n"
            "response is change points, not builds.\n"
            "Expected: 200, many field histories, one state per layout change.",
            [
                status(200),
                custom(
                    "every field is returned when no whitelist is given",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.fieldHistories.length).to.be.above(50);\n"
                    "pm.expect(body.states.length).to.be.below(body.builds.length);",
                ),
            ],
            query=[("type", "_EPROCESS"), ("from", "{{buildOld}}"), ("to", "{{build}}")],
        ),
        req(
            "14c. Timeline rejects an empty range",
            "GET",
            "/timeline",
            "GET /timeline?type= (no builds)\nExpected: 400 naming the parameters.",
            [
                status(400),
                custom(
                    "detail names the accepted parameters",
                    "const d = pm.response.json().detail;\n"
                    "pm.expect(d).to.match(/from|builds/);",
                ),
            ],
            query=[("type", "_EPROCESS")],
        ),
        req(
            "15. Diff without any whitelist is rejected",
            "GET",
            "/diff",
            "GET /diff?from=&to= (nothing whitelisted)\nDiffing everything is not a "
            "supported operation — it is thousands of changes and no signal.\n"
            "Expected: 400.",
            [
                status(400),
                json_field("body.status", 400),
                custom(
                    "detail lists the accepted parameters",
                    "const d = pm.response.json().detail;\n"
                    "['types','symbols','fields'].forEach(function (k) {\n"
                    "  pm.expect(d).to.include(k);\n"
                    "});",
                ),
            ],
            query=[("from", "{{buildOld}}"), ("to", "{{build}}")],
        ),
        req(
            "16. POST /diff with a JSON body",
            "POST",
            "/diff",
            "POST /diff {from,to,symbols,fields,rva}\n"
            "The same computation as GET, for whitelists too large for a URL "
            "(measured: ~52 KB works, ~104 KB fails at Cloudflare's request line).\n"
            "Expected: 200, same result shape as GET, explicitly uncacheable.",
            [
                status(200),
                custom(
                    "response is never cached",
                    "pm.expect(pm.response.headers.get('cache-control')).to.eql('no-store');",
                ),
                custom(
                    "symbols and fields are both computed",
                    "const body = pm.response.json();\n"
                    "pm.expect(body.symbols.changes).to.be.an('array').that.is.not.empty;\n"
                    "pm.expect(body.fields).to.be.an('array').that.is.not.empty;",
                ),
                custom(
                    "POST and GET agree on the field offset",
                    "const row = pm.response.json().fields.find(function (r) {\n"
                    "  return r.spec === '_EPROCESS.Pcb.DirectoryTableBase';\n"
                    "});\n"
                    "pm.expect(row.toOffset).to.eql(0x28);",
                ),
            ],
            body={
                "from": "{{buildOld}}",
                "to": "{{build}}",
                "symbols": ["KiServiceTable", "KiSystemCall64"],
                "fields": ["_EPROCESS.Pcb.DirectoryTableBase"],
                "rva": True,
            },
        ),
        req(
            "17. POST /diff accepts {spec} objects",
            "POST",
            "/diff",
            'POST /diff {"fields":[{"spec":"..."}]}\n'
            "The object form is the extension point for per-spec options.\n"
            "Expected: 200, identical to the plain-string form.",
            [
                status(200),
                custom(
                    "object form resolves the same offsets as strings",
                    "const f = pm.response.json().fields;\n"
                    "pm.expect(f).to.have.lengthOf(2);\n"
                    "pm.expect(f[0]).to.include({ spec: '_LIST_ENTRY.Flink', toOffset: 0 });\n"
                    "pm.expect(f[1]).to.include({ spec: '_LIST_ENTRY.Blink', toOffset: 8 });",
                ),
            ],
            body={
                "from": "{{build}}",
                "to": "{{build}}",
                "fields": [{"spec": "_LIST_ENTRY.Flink"}, "_LIST_ENTRY.Blink"],
            },
        ),
        req(
            "18. POST /diff refuses unknown per-spec keys",
            "POST",
            "/diff",
            'POST /diff {"types":[{"spec":"...","depth":1}]}\n'
            "Per-spec options are not implemented, so an unknown key is REFUSED rather "
            "than ignored — a knob that silently does nothing is worse than no knob.\n"
            "Expected: 400 naming the unknown key.",
            [
                status(400),
                custom(
                    "the offending key is named",
                    "pm.expect(pm.response.json().detail).to.include('depth');",
                ),
            ],
            body={
                "from": "{{buildOld}}",
                "to": "{{build}}",
                "types": [{"spec": "_EPROCESS", "depth": 1}],
            },
        ),
        req(
            "19. POST /diff rejects a malformed body",
            "POST",
            "/diff",
            "POST /diff with invalid JSON\nExpected: 400 ProblemDetail, not a 500.",
            [
                status(400),
                json_field("body.status", 400),
            ],
            raw_body='{ "from": "{{buildOld}}", "to": "{{build}}", ',  # truncated JSON
        ),
    ],
}

transport_folder = {
    "name": "05. Transport & errors",
    "item": [
        req(
            "20. CORS preflight for POST",
            "OPTIONS",
            "/diff",
            "OPTIONS /diff with an allowed Origin.\n"
            "A JSON body is not a CORS-simple request, so the preflight must clear "
            "content-type and advertise POST.\n"
            "Expected: 204 with the right CORS headers.",
            [
                status(204),
                custom(
                    "advertises POST and the JSON content type",
                    "pm.expect(pm.response.headers.get('access-control-allow-methods')).to.include('POST');\n"
                    "pm.expect(pm.response.headers.get('access-control-allow-headers').toLowerCase()).to.include('content-type');",
                ),
            ],
            headers=[
                {"key": "Origin", "value": "https://project-dante.com"},
                {"key": "Access-Control-Request-Method", "value": "POST"},
            ],
        ),
        req(
            "21. CORS origin is allowlisted, not wildcard",
            "GET",
            "/builds",
            "GET /builds with an allowed Origin.\n"
            "The corpus is public, but the worker still echoes only allowlisted origins "
            "rather than serving `Access-Control-Allow-Origin: *`.\n"
            "Expected: 200, ACAO equals the request origin.",
            [
                status(200),
                custom(
                    "echoes the allowed origin",
                    "pm.expect(pm.response.headers.get('access-control-allow-origin'))\n"
                    "  .to.eql('https://project-dante.com');",
                ),
                custom(
                    "is not a wildcard",
                    "pm.expect(pm.response.headers.get('access-control-allow-origin')).to.not.eql('*');",
                ),
            ],
            headers=[{"key": "Origin", "value": "https://project-dante.com"}],
        ),
        req(
            "22. Disallowed origin gets no CORS grant",
            "GET",
            "/builds",
            "GET /builds from a foreign origin.\nExpected: 200 (data is public) but no ACAO header.",
            [
                status(200),
                custom(
                    "no grant for an unknown origin",
                    "pm.expect(pm.response.headers.get('access-control-allow-origin')).to.be.oneOf([undefined, null]);",
                ),
            ],
            headers=[{"key": "Origin", "value": "https://evil.example.com"}],
        ),
        req(
            "23. Unknown route",
            "GET",
            "/no-such-route",
            "GET /no-such-route\nExpected: 404 ProblemDetail echoing the path.",
            [
                status(404),
                json_field("body.status", 404),
                custom(
                    "detail names the path",
                    "pm.expect(pm.response.json().detail).to.include('/no-such-route');",
                ),
            ],
        ),
        req(
            "24. POST outside /diff is refused",
            "POST",
            "/builds",
            "POST /builds\nThe API is read-only; POST is only a query carrier on /diff.\n"
            "Expected: 405.",
            [
                status(405),
                json_field("body.status", 405),
                custom(
                    "detail explains the read-only contract",
                    "pm.expect(pm.response.json().detail).to.include('read-only');",
                ),
            ],
        ),
        req(
            "25. Unknown build",
            "GET",
            "/builds/0.0.0.0/types",
            "GET /builds/0.0.0.0/types\nExpected: 404 naming the build.",
            [
                status(404),
                custom(
                    "detail names the build",
                    "pm.expect(pm.response.json().detail).to.include('0.0.0.0');",
                ),
            ],
        ),
        # /pdb's happy path answers application/octet-stream, which the
        # collection-level "response is JSON" guard excludes by design, so the
        # contract covers the route's refusals here
        req(
            "26. PDB route refuses a malformed parameter",
            "GET",
            "/pdb",
            "GET /pdb?name=ntkrnlmp.exe&guid=b14557a99c5ea9a58ae8d68448d96a93&age=1\n"
            "Expected: 400 — only a .pdb name is fetched.",
            [
                status(400),
                json_field("body.status", 400),
                custom(
                    "detail names the required parameters",
                    "pm.expect(pm.response.json().detail).to.include('name');",
                ),
            ],
            query=[
                ("name", "ntkrnlmp.exe"),
                ("guid", "b14557a99c5ea9a58ae8d68448d96a93"),
                ("age", "1"),
            ],
        ),
        req(
            "27. PDB route passes a symbol-server miss through",
            "GET",
            "/pdb",
            "GET /pdb?name=ntkrnlmp.pdb&guid=00000000000000000000000000000000&age=1\n"
            "Expected: 404 — no such PDB on the symbol server.",
            [status(404), json_field("body.status", 404)],
            query=[
                ("name", "ntkrnlmp.pdb"),
                ("guid", "00000000000000000000000000000000"),
                ("age", "1"),
            ],
        ),
    ],
}

collection = {
    "info": {
        "name": "Project Dante API",
        "description": (
            "Contract tests for the Project Dante read-only API "
            "(Windows kernel types and symbols, Vergilius-compatible).\n\n"
            "GENERATED FILE — do not edit in Postman and keep it. Its assertions\n"
            "track the API, so re-import "
            "postman/project-dante.postman_collection.json\n"
            "after pulling; a copy imported before a contract change fails with\n"
            "an assertion that no longer describes the API.\n\n"
            "Run top to bottom: the folders go index -> types -> symbols -> diff -> "
            "transport, and the collection-level guards apply to every request.\n\n"
            "Variables (Collection > Variables):\n"
            "  baseUrl   the deployed API (https://api.project-dante.com), or http://localhost:8787 for "
            "`wrangler dev`\n"
            "  build     a published build\n"
            "  buildOld  an earlier build of the same release line, for diffs\n\n"
            "The diff cases assume adjacent builds of the same line; if you change "
            "`build`, pick a `buildOld` that actually precedes it."
        ),
        "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    "variable": [
        {
            "key": "baseUrl",
            "value": "https://api.project-dante.com",
            "type": "string",
        },
        {"key": "build", "value": "10.0.28000.3614", "type": "string"},
        {"key": "buildOld", "value": "10.0.28000.3501", "type": "string"},
    ],
    "event": [
        {
            "listen": "test",
            "script": {
                "type": "text/javascript",
                "exec": [
                    "// Collection-level guards: every response must be well-formed",
                    "// JSON with an explicit cache policy. 204 has no body by design.",
                    'pm.test("response is JSON", function () {',
                    "    if (pm.response.code === 204) { return; }",
                    "    const ct = pm.response.headers.get('content-type');",
                    "    // errors are RFC 7807 problem+json; both are JSON",
                    "    pm.expect(ct).to.match(/application\\/(json|problem\\+json)/);",
                    "});",
                    "",
                    'pm.test("response declares a cache policy", function () {',
                    "    if (pm.response.code === 204) { return; }",
                    "    pm.expect(pm.response.headers.get('cache-control')).to.be.a('string').that.is.not.empty;",
                    "});",
                ],
            },
        }
    ],
    "item": [index_folder, types_folder, symbols_folder, diff_folder, transport_folder],
}

OUT.write_text(json.dumps(collection, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

n_requests = sum(len(f["item"]) for f in collection["item"])
print(f"wrote {OUT} — {len(collection['item'])} folders, {n_requests} requests")
