import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import {
  appendState,
  compareVersions,
  extendPresence,
  type TimelineIndex,
} from "@dante/shared";
import { isAnonymous } from "../src/flatten/flatten.js";

/**
 * Builds the timeline index from the committed corpus, for every binary in
 * the store (the multi-binary expansion: each binary's buildnumber space is
 * independent, so timelines are built and stored per binary).
 *
 * One file per type holding CHANGE POINTS only: a build whose layout matches
 * the previous state's is not stored, it inherits. Over the whole corpus that
 * is ~1.3 states per type, which is what makes an unbounded range affordable
 * — 78 builds of _EPROCESS fit in 6 entries.
 *
 * Incremental by default: builds already covered are skipped, so a normal
 * ingest run touches only the new build's types. `--full` rebuilds from
 * scratch (use after changing the format). `--binary <name>` restricts the
 * run to one binary.
 *
 * Usage: tsx scripts/build-timelines.ts [--full] [--binary netio.sys]
 */

export interface TimelineBuildOptions {
  full?: boolean;
  onlyBinary?: string;
}

/** Builds (or incrementally extends) the timelines of the repo at `root`. */
export function buildAll(root: string, opts: TimelineBuildOptions = {}): void {
  const store = join(root, "data", "store");
  const out = join(root, "data", "timelines");
  const index = JSON.parse(readFileSync(join(store, "index.json"), "utf-8")) as {
    builds: Array<{ buildnumber: string; binary: string; arch: string; misattributed?: boolean }>;
  };

  const targets = new Map<string, { binary: string; arch: string; versions: string[] }>();
  for (const b of index.builds) {
    if (opts.onlyBinary && b.binary !== opts.onlyBinary) continue;
    // misattributed builds (the other arch's PDB under this identity) never
    // join the namespace's timeline: their layouts are foreign
    if (b.misattributed) continue;
    const k = `${b.binary}/${b.arch}`;
    let t = targets.get(k);
    if (!t) {
      t = { binary: b.binary, arch: b.arch, versions: [] };
      targets.set(k, t);
    }
    t.versions.push(b.buildnumber);
  }

  if (targets.size === 0) {
    console.log(`[timelines] no builds for ${opts.onlyBinary ?? "(none)"}`);
    return;
  }
  for (const t of targets.values()) {
    buildBinary(store, out, t.binary, t.arch, t.versions, opts);
  }
}

const isScript =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isScript) {
  const full = process.argv.includes("--full");
  const binaryArgIdx = process.argv.indexOf("--binary");
  const onlyBinary = binaryArgIdx >= 0 ? process.argv[binaryArgIdx + 1] : undefined;
  buildAll(join(import.meta.dirname, "..", ".."), { full, onlyBinary });
}

function coveredBuilds(dir: string): Set<string> {
  const p = join(dir, "covered.json");
  if (!existsSync(p)) return new Set();
  return new Set(JSON.parse(readFileSync(p, "utf-8")) as string[]);
}

function safeName(typeName: string): string {
  // a type name is a C identifier; keep it readable, refuse anything that
  // would escape the directory
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(typeName)) return "";
  return typeName;
}

function buildBinary(
  store: string,
  out: string,
  binary: string,
  arch: string,
  versions: string[],
  opts: TimelineBuildOptions,
): void {
  const full = opts.full ?? false;
  const outDir = join(out, binary, arch);
  if (full && existsSync(outDir)) {
    // a full rebuild must start from nothing, or appendState() would stack
    // new states on top of the old ones
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });

  const loadDump = (version: string): {
    types: Array<{
      name: string;
      sizeof: number;
      data: Array<{
        name: string;
        offset: number;
        id: number;
        bitfieldWidth?: number;
        bitfieldPosition?: number;
        nested?: { kind: string; sizeof: number; data: unknown[] };
      }>;
    }>;
    typeTable: Record<string, { k: string; n?: string }>;
  } => {
    const p = join(store, "dumps", binary, arch, `${version}.json.br`);
    return JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8"));
  };

  const all = versions.slice().sort(compareVersions);
  const done = full ? new Set<string>() : coveredBuilds(outDir);
  const todo = all.filter((v) => !done.has(v));

  if (todo.length === 0) {
    console.log(`[timelines ${binary}] up to date (${all.length} builds covered)`);
    return;
  }
  console.log(`[timelines ${binary}] ${todo.length} new build(s) of ${all.length}`);

  // load every existing type index once, mutate in memory, write back only
  // the ones that changed
  const cache = new Map<string, TimelineIndex>();
  const load = (typeName: string): TimelineIndex => {
    const hit = cache.get(typeName);
    if (hit) return hit;
    const p = join(outDir, `${typeName}.json`);
    const idx: TimelineIndex = existsSync(p)
      ? (JSON.parse(readFileSync(p, "utf-8")) as TimelineIndex)
      : { type: typeName, binary, arch, states: [] };
    cache.set(typeName, idx);
    return idx;
  };

  const dirty = new Set<string>();

  // An anonymous struct/union has no published type, so it has no index of
  // its own to walk into. Give each one a synthetic, path-qualified name and
  // index it like any other type; the parent's `types` map then points at it
  // and resolveNestedPath descends without knowing it was anonymous.
  // "__anon__" cannot collide with a real type: identifiers with two leading
  // underscores are reserved to the implementation.
  const ANON = "__anon__";

  // A name in angle brackets is compiler-generated. Anonymous structs and
  // unions are indexed under a synthetic key by indexAnon(); anonymous enums
  // are leaves with nothing to descend into, so recording their tag name
  // would leave a reference to an index that does not exist.
  const namedAggregate = (tt: { k: string; n?: string } | undefined): boolean =>
    tt != null &&
    (tt.k === "struct" || tt.k === "union" || tt.k === "enum") &&
    typeof tt.n === "string" &&
    !isAnonymous(tt.n);

  const indexAnon = (
    version: string,
    parentName: string,
    field: { name: string; nested?: { kind: string; sizeof: number; data: unknown[] } },
    dump: ReturnType<typeof loadDump>,
    typesOut: Record<string, string>,
  ): void => {
    if (!field.nested) return;
    const key = safeName(`${ANON}${parentName}_${field.name}`);
    if (key === "") return;
    typesOut[field.name] = key;

    const fields: Record<string, number> = {};
    const types: Record<string, string> = {};
    for (const row of field.nested.data as Array<{ name: string; offset: number; id: number; nested?: { kind: string; sizeof: number; data: unknown[] } }>) {
      fields[row.name] = row.offset;
      const tt = dump.typeTable?.[String(row.id)];
      if (namedAggregate(tt)) types[row.name] = tt!.n!;
      indexAnon(version, key, row, dump, types);
    }
    const next: Parameters<typeof appendState>[1] = {
      from: version,
      sizeof: field.nested.sizeof,
      fields,
    };
    if (Object.keys(types).length > 0) next.types = types;
    if (appendState(load(key), next)) dirty.add(key);  };

  for (const version of todo) {
    const dump = loadDump(version);
    const prevBuild = all[all.indexOf(version) - 1] ?? null;
    for (const t of dump.types) {
      const name = safeName(t.name);
      if (name === "") continue;
      const fields: Record<string, number> = {};
      // only members that are NAMED aggregates can be walked into, so only
      // those need their type name stored (13% of members)
      const types: Record<string, string> = {};
      // bitfield placement: recorded only when the dump knows the position —
      // a pre-position dump omits the map entirely (an unmeasured state
      // never claims a bitfield change against a measured one)
      let bitfields: Record<string, { position: number; width: number }> | undefined;
      for (const row of t.data) {
        fields[row.name] = row.offset;
        if (row.bitfieldWidth != null && row.bitfieldPosition != null) {
          (bitfields ??= {})[row.name] = {
            position: row.bitfieldPosition,
            width: row.bitfieldWidth,
          };
        }
        const tt = dump.typeTable?.[String(row.id)];
        if (namedAggregate(tt)) types[row.name] = tt!.n!;
        indexAnon(version, name, row, dump, types);
      }
      const idx = load(name);
      const state: Parameters<typeof appendState>[1] = { from: version, sizeof: t.sizeof, fields };
      if (Object.keys(types).length > 0) state.types = types;
      if (bitfields != null) state.bitfields = bitfields;
      // absence is first-class: presence grows only across contiguous builds
      extendPresence((idx.presence ??= []), version, prevBuild);
      appendState(idx, state);
      // every present build extends (or opens) presence, so the file changes
      // even when the layout did not
      dirty.add(name);
    }
  }

  for (const name of dirty) {
    const idx = cache.get(name)!;
    // newest last, so stateAt() can inherit forward from any point
    idx.states.sort((a, b) => compareVersions(a.from, b.from));
    writeFileSync(join(outDir, `${name}.json`), JSON.stringify(idx) + "\n");
  }

  const covered = [...done, ...todo].sort(compareVersions);
  writeFileSync(join(outDir, "covered.json"), JSON.stringify(covered) + "\n");

  const types = readdirSync(outDir).filter((f) => f.endsWith(".json") && f !== "covered.json").length;
  console.log(
    `[timelines ${binary}] ${dirty.size} type(s) updated, ${types} type file(s), ${covered.length} build(s) covered`,
  );
}
