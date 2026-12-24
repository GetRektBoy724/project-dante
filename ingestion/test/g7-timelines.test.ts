import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions, compareVersionsDesc, type TimelineIndex } from "@dante/shared";
import { buildAll } from "../scripts/build-timelines.js";
import { isAnonymous } from "../src/flatten/flatten.js";

/**
 * G7 — timeline/store consistency. Enriching the build index (MSU delta
 * recovery, ARM64, multi-binary) must never corrupt the timeline indexes
 * that were built from an earlier, smaller corpus.
 *
 * The incident: extendPresence() only looked at the LAST presence interval,
 * so a build wedged between already-covered builds opened a spurious
 * single-build interval, and _EPROCESS accumulated 24 overlapping, unsorted
 * spans that emitted impossible absence windows ("after 28000 but before
 * 17763") across 7,176 lines of pseudocode.
 *
 * Layer 1: structural invariants over every committed timeline file —
 * spans sorted, disjoint, every state's `from` inside a span, every covered
 * build present for types that exist in it.
 * Layer 2: deep sampled cross-check — decode real dumps and verify presence
 * and a field offset against the timeline, for a stratified sample of builds
 * (a full pass is ~7 CPU-minutes; the sample catches what structure cannot).
 * Layer 3: end-to-end regression — a synthetic store enriched out of order
 * (the exact MSU wedge) must produce one clean interval.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const STORE = join(ROOT, "data", "store");
const TIMELINES = join(ROOT, "data", "timelines");

interface StoreIndex {
  builds: Array<{ buildnumber: string; binary: string; arch: string; file: string; misattributed?: boolean }>;
}

function loadStoreIndex(): StoreIndex {
  return JSON.parse(readFileSync(join(STORE, "index.json"), "utf-8"));
}

function timelineDirs(): Array<{ dir: string; binary: string; arch: string }> {
  const out: Array<{ dir: string; binary: string; arch: string }> = [];
  if (!existsSync(TIMELINES)) return out;
  for (const binary of readdirSync(TIMELINES)) {
    const bdir = join(TIMELINES, binary);
    if (!readdirSync(bdir).every((f) => existsSync(join(bdir, f)))) continue;
    for (const arch of readdirSync(bdir)) {
      out.push({ dir: join(bdir, arch), binary, arch });
    }
  }
  return out;
}

function loadTimeline(dir: string, type: string): TimelineIndex {
  return JSON.parse(readFileSync(join(dir, `${type}.json`), "utf-8"));
}

describe("G7 layer 1: structural invariants over committed timelines", () => {
  const dirs = timelineDirs();
  beforeAll(() => {
    expect(dirs.length).toBeGreaterThan(0);
  });

  it("presence spans are sorted, disjoint, and non-empty", () => {
    const bad: string[] = [];
    for (const { dir, binary, arch } of dirs) {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".json") || f === "covered.json") continue;
        const idx = loadTimeline(dir, f.replace(/\.json$/, ""));
        const spans = idx.presence ?? [];
        for (let i = 0; i < spans.length; i++) {
          if (compareVersions(spans[i]!.from, spans[i]!.to) > 0) {
            bad.push(`${binary}/${arch}/${f}: span ${i} inverts (from > to)`);
          }
          if (i > 0 && compareVersions(spans[i - 1]!.to, spans[i]!.from) >= 0) {
            bad.push(
              `${binary}/${arch}/${f}: spans ${i - 1},${i} overlap or are unsorted ` +
                `(${spans[i - 1]!.to} >= ${spans[i]!.from})`,
            );
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("every state's `from` build lies inside a presence span", () => {
    const bad: string[] = [];
    for (const { dir, binary, arch } of dirs) {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".json") || f === "covered.json") continue;
        const idx = loadTimeline(dir, f.replace(/\.json$/, ""));
        const spans = idx.presence ?? [];
        if (spans.length === 0) continue;
        for (const s of idx.states) {
          const covered = spans.some(
            (p) => compareVersions(p.from, s.from) <= 0 && compareVersions(s.from, p.to) <= 0,
          );
          if (!covered) {
            bad.push(`${binary}/${arch}/${f}: state ${s.from} outside all spans`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("covered.json matches the store index minus quarantined builds, and _EPROCESS-grade types have exactly one span", () => {
    const store = loadStoreIndex();
    for (const { dir, binary, arch } of dirs) {
      const coveredPath = join(dir, "covered.json");
      expect(existsSync(coveredPath), `${binary}/${arch} missing covered.json`).toBe(true);
      const covered = JSON.parse(readFileSync(coveredPath, "utf-8")) as string[];
      const expected = store.builds
        .filter((b) => b.binary === binary && b.arch === arch && !b.misattributed)
        .map((b) => b.buildnumber)
        .sort(compareVersions);
      expect(covered).toEqual(expected);
      // quarantined builds must not sneak back into covered.json: their
      // layouts are the other arch's, and they are excluded from the
      // timeline construction on purpose
      const coveredSet = new Set(covered);
      const leaked = store.builds
        .filter((b) => b.binary === binary && b.arch === arch && b.misattributed && coveredSet.has(b.buildnumber));
      expect(leaked, `quarantined builds leaked into ${binary}/${arch} covered.json`).toEqual([]);
    }

    const eproc = loadTimeline(join(TIMELINES, "ntoskrnl.exe", "x64"), "_EPROCESS");
    expect((eproc.presence ?? []).length).toBe(1);
    expect(eproc.presence![0]).toEqual({
      from: "10.0.10240.16384",
      to: "10.0.28000.3779",
    });
  });

  it("the store index is in canonical order (newest-first by version)", () => {
    // the store's writeIndex canonicalization is the contract /builds serves;
    // a hand-resolved merge once shipped a Python-sorted index that broke
    // every position-based consumer (Postman pins, newest-first listing)
    const store = loadStoreIndex();
    for (let i = 0; i + 1 < store.builds.length; i++) {
      const a = store.builds[i]!.buildnumber;
      const b = store.builds[i + 1]!.buildnumber;
      // equal versions keep insertion order (ties across binaries are
      // legal); a later entry may never sort strictly newer — and the
      // comparator is negative when the FIRST argument is newer
      expect(compareVersionsDesc(a, b)).toBeLessThanOrEqual(0);
    }
    const raw = readFileSync(join(TIMELINES, "..", "store", "index.json"), "utf-8");
    const parsed = JSON.parse(raw) as { types: Record<string, Record<string, string[]>> };
    for (const name of Object.keys(parsed.types)) {
      for (const bin of Object.keys(parsed.types[name]!)) {
        const list = parsed.types[name]![bin]!;
        expect([...list].sort()).toEqual(list);
      }
    }
  });
});

describe("G7 layer 2: sampled presence/offset cross-check against real dumps", () => {
  const store = loadStoreIndex();

  /**
   * Stratified sample: for each binary/arch, spread evenly across the sorted
   * build list so the MSU wedges and the range edges are all represented.
   */
  const SAMPLE_PER_NAMESPACE = 8;

  function sample(namespace: { binary: string; arch: string; builds: typeof store.builds }) {
    const sorted = namespace.builds
      .slice()
      .sort((a, b) => compareVersions(a.buildnumber, b.buildnumber));
    const picks: typeof sorted = [];
    for (let i = 0; i < SAMPLE_PER_NAMESPACE; i++) {
      const at = Math.floor(((i + 0.5) * sorted.length) / SAMPLE_PER_NAMESPACE);
      picks.push(sorted[at]!);
    }
    return picks;
  }

  it("a type present in a sampled dump has a presence span covering that build", () => {
    const bad: string[] = [];
    const probes = new Set<string>(["_EPROCESS", "_KPROCESS", "_ETHREAD"]);
    for (const binary of [...new Set(store.builds.map((b) => b.binary))]) {
      for (const arch of [
        ...new Set(store.builds.filter((b) => b.binary === binary).map((b) => b.arch)),
      ]) {
        const builds = store.builds.filter((b) => b.binary === binary && b.arch === arch);
        for (const pick of sample({ binary, arch, builds })) {
          const dir = join(TIMELINES, binary, arch);
          if (!existsSync(dir)) continue;
          const dump = JSON.parse(
            brotliDecompressSync(
              readFileSync(join(STORE, pick.file.replace(/^dumps\//, "dumps/"))),
            ).toString("utf-8"),
          ) as { types: Array<{ name: string; sizeof: number; data: Array<{ name: string; offset: number }> }> };
          for (const t of dump.types) {
            if (!probes.has(t.name)) continue;
            const idx = loadTimeline(dir, t.name);
            const spans = idx.presence ?? [];
            const covered = spans.some(
              (p) =>
                compareVersions(p.from, pick.buildnumber) <= 0 &&
                compareVersions(pick.buildnumber, p.to) <= 0,
            );
            if (!covered) {
              bad.push(
                `${binary}/${arch} ${t.name} exists in ${pick.buildnumber} but no span covers it`,
              );
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("field offsets in a sampled dump match the timeline state in effect", () => {
    const bad: string[] = [];
    const probe = "_EPROCESS";
    const builds = store.builds.filter(
      (b) => b.binary === "ntoskrnl.exe" && b.arch === "x64" && b.file,
    );
    const dir = join(TIMELINES, "ntoskrnl.exe", "x64");
    const idx = loadTimeline(dir, probe);
    for (const pick of sample({ binary: "ntoskrnl.exe", arch: "x64", builds })) {
      const dump = JSON.parse(
        brotliDecompressSync(readFileSync(join(STORE, pick.file))).toString("utf-8"),
      ) as { types: Array<{ name: string; sizeof: number; data: Array<{ name: string; offset: number }> }> };
      const type = dump.types.find((t) => t.name === probe);
      if (!type) continue;
      let inEffect = idx.states[0] ?? null;
      for (const s of idx.states) {
        if (compareVersions(s.from, pick.buildnumber) <= 0) inEffect = s;
      }
      if (inEffect == null) continue;
      for (const field of type.data.slice(0, 40)) {
        const want = inEffect.fields[field.name];
        if (want != null && want !== field.offset) {
          bad.push(
            `${pick.buildnumber} ${probe}.${field.name}: dump ${field.offset} vs timeline ${want}`,
          );
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("G7 layer 3: out-of-order enrichment keeps timelines sane (the MSU wedge)", () => {
  const tmp = join(ROOT, "data", ".g7-fixture");
  const B = "ntoskrnl.exe";
  const A = "x64";

  /** Minimal synthetic dump: three types, one with a mid-range layout change. */
  function dump(version: string, mode: "old" | "new"): string {
    const xOff = mode === "old" ? 8 : 16;
    return JSON.stringify({
      types: [
        {
          name: "_T",
          sizeof: mode === "old" ? 64 : 72,
          data: [
            { name: "A", offset: 0, id: 1 },
            { name: "X", offset: xOff, id: 1 },
          ],
        },
        { name: "_U", sizeof: 16, data: [{ name: "B", offset: 0, id: 1 }] },
      ],
      typeTable: { "1": { k: "uint32" } },
    });
  }

  function writeDump(version: string, mode: "old" | "new"): void {
    const p = join(tmp, "data", "store", "dumps", B, A, `${version}.json.br`);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, brotliCompressSync(dump(version, mode)));
  }

  function storeIndex(versions: string[]): void {
    mkdirSync(join(tmp, "data", "store"), { recursive: true });
    writeFileSync(
      join(tmp, "data", "store", "index.json"),
      JSON.stringify({
        builds: versions.map((v) => ({
          buildnumber: v,
          binary: B,
          arch: A,
          file: `dumps/${B}/${A}/${v}.json.br`,
        })),
      }),
    );
  }

  beforeAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("an incrementally enriched wedge merges into the covering interval", () => {
    // 1. initial corpus: two far-apart builds
    const v1 = "10.0.15000.1";
    const v3 = "10.0.19000.1";
    writeDump(v1, "old");
    writeDump(v3, "new");
    storeIndex([v1, v3]);
    buildAll(tmp);

    const t1 = loadTimeline(join(tmp, "data", "timelines", B, A), "_T");
    expect(t1.presence).toEqual([{ from: v1, to: v3 }]);

    // 2. MSU recovery wedges a build between them (incremental, NOT --full)
    const v2 = "10.0.17000.1";
    writeDump(v2, "old");
    storeIndex([v1, v2, v3]);
    buildAll(tmp);

    // 3. the wedge must be absorbed, not appended as a spurious span
    const t2 = loadTimeline(join(tmp, "data", "timelines", B, A), "_T");
    expect(t2.presence).toEqual([{ from: v1, to: v3 }]);
    // the wedged build carries the OLD layout, so it becomes a change
    // point inheriting X=8 until v3 — states grow, presence stays clean
    expect(t2.states.map((s) => s.fields.X)).toEqual([8, 8, 16]);
  });

  it("a full rebuild of the enriched store produces the same single interval", () => {
    buildAll(tmp, { full: true });
    const t = loadTimeline(join(tmp, "data", "timelines", B, A), "_T");
    expect(t.presence).toEqual([{ from: "10.0.15000.1", to: "10.0.19000.1" }]);
  });

  it("a build between gaps opens a NEW interval, not a wedge (legitimate absence)", () => {
    // _U disappears in the middle build, then returns
    rmSync(tmp, { recursive: true, force: true });
    const v1 = "10.0.15000.1";
    const v2 = "10.0.17000.1";
    const v3 = "10.0.19000.1";
    writeDump(v1, "old");
    writeDump(v2, "old");
    writeDump(v3, "new");
    // v2's dump lacks _U
    const v2dump = JSON.parse(dump(v2, "old")) as {
      types: Array<{ name: string }>;
    };
    v2dump.types = v2dump.types.filter((t) => t.name !== "_U");
    const p = join(tmp, "data", "store", "dumps", B, A, `${v2}.json.br`);
    writeFileSync(p, brotliCompressSync(JSON.stringify(v2dump)));
    storeIndex([v1, v2, v3]);
    buildAll(tmp);

    const u = loadTimeline(join(tmp, "data", "timelines", B, A), "_U");
    expect(u.presence).toEqual([
      { from: v1, to: v1 },
      { from: v3, to: v3 },
    ]);
  });

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });
});
