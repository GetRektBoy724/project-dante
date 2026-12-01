import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { vergilize, type VergilizedDb } from "../src/vergilize/vergilize.js";
import { DumpAdapter, diff, ChangeKind, type Change, type TypeLike } from "@dante/shared";
import type { PdbEnvelope, Record } from "@dante/shared";

/**
 * DumpAdapter cross-validation: the dump-based diff (typeTable path — what
 * the site/worker run) vs the envelope-based diff (the G-DIFF spike's path)
 * on the same real build pair, change-for-change. If the two agree, the
 * adapter is faithful; any disagreement is either a bug or a documented
 * boundary of the dump shape.
 */

const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");
const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const REG = join(import.meta.dirname, "..", "..", "data", "known-builds.json");

const OLDER = process.argv[2] ?? "10.0.28000.3231";
const NEWER = process.argv[3] ?? "10.0.28000.3614";
const WATCHED = ["_EPROCESS", "_KPROCESS", "_KTHREAD", "_KPRCB", "_IRP", "_LIST_ENTRY"];

// ---------- envelope path (the spike's adapter, modifier-chasing included) ----------

function toTypeLike(db: VergilizedDb, records: Map<number, Record>, ti: number, depth = 0): TypeLike {
  const rec = records.get(ti);
  const node = db.nodes.get(ti);
  if (depth > 24) return { kind: "base", name: "…" };

  if (rec && rec.kind === "modifier" && rec.underlying_type != null) {
    return toTypeLike(db, records, rec.underlying_type, depth + 1);
  }
  if (rec && rec.kind !== "fieldlist" && rec.forwardDecl && rec.name) {
    const defTi = db.byName.get(rec.name);
    if (defTi != null) return toTypeLike(db, records, defTi, depth + 1);
  }

  if (node && (node.kind === "struct" || node.kind === "union")) {
    if (node.name) return { kind: "ref", name: node.name, base: node.kind, fields: [] };
    return {
      kind: node.kind,
      name: null,
      sizeof: node.sizeof,
      fields: node.fields.map((f) => ({
        name: f.name,
        offset: f.offset,
        bitfieldWidth: f.bitfieldWidth,
        type: toTypeLike(db, records, f.typeIndex, depth + 1),
      })),
    };
  }
  if (node && node.kind === "enum") {
    return { kind: "enum", name: node.name, constants: node.constants ?? [], fields: [] };
  }
  if (rec?.kind === "pointer") {
    const target = rec.underlying_type ?? 0;
    const tn = db.nodes.get(target);
    if (tn && (tn.kind === "struct" || tn.kind === "union") && tn.name) {
      return { kind: "pointer", name: null, targetType: { kind: "ref", name: tn.name, base: tn.kind, fields: [] } };
    }
    return { kind: "pointer", name: null, targetType: toTypeLike(db, records, target, depth + 1) };
  }
  if (rec?.kind === "array") {
    const el = rec.underlying_type ?? 0;
    const dims = (rec.data ?? []).map(Number);
    return { kind: "array", name: null, element: toTypeLike(db, records, el, depth + 1), count: dims.length > 0 ? dims[0] : 0 };
  }
  if (rec?.kind === "bitfield") return { kind: "base", name: `bf:${rec.underlying_type}` };
  if (rec?.name) return { kind: "base", name: rec.name };
  return { kind: "base", name: `t${ti}` };
}

function inlineTop(db: VergilizedDb, records: Map<number, Record>, ti: number): TypeLike {
  const node = db.nodes.get(ti)!;
  return {
    kind: node.kind,
    name: node.name,
    sizeof: node.sizeof,
    fields: node.fields.map((f) => ({
      name: f.name,
      offset: f.offset,
      bitfieldWidth: f.bitfieldWidth,
      type: toTypeLike(db, records, f.typeIndex),
    })),
  };
}

function loadEnvelope(version: string): { db: VergilizedDb; records: Map<number, Record> } {
  const reg = JSON.parse(readFileSync(REG, "utf-8"));
  const sha = reg.builds.find((b: { version: string }) => b.version.split(" ")[0] === version)?.sha256;
  if (!sha) throw new Error(`no registry entry for ${version}`);
  const pdb = join(CACHE, `${sha.slice(0, 12)}.pdb`);
  if (!existsSync(pdb)) throw new Error(`no cached PDB for ${version}`);
  const res = spawnSync(CLI, [pdb], { maxBuffer: 256 * 1024 * 1024 });
  const env: PdbEnvelope = JSON.parse(res.stdout.toString());
  const db = vergilize(env);
  return { db, records: new Map(env.records.map((r) => [r.typeIndex, r] as const)) };
}

// ---------- dump path (what the site/worker run) ----------

function loadDump(version: string) {
  const p = join(STORE, "dumps", "ntoskrnl.exe", "x64", `${version}.json.br`);
  return JSON.parse(brotliDecompressSync(readFileSync(p)).toString("utf-8"));
}

// ---------- comparison ----------

function composition(changes: Change[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of changes) m.set(c.kind, (m.get(c.kind) ?? 0) + 1);
  return m;
}

const A_env = loadEnvelope(OLDER);
const B_env = loadEnvelope(NEWER);
const A_dump = loadDump(OLDER);
const B_dump = loadDump(NEWER);

let allAgree = true;

for (const name of WATCHED) {
  const aTi = A_env.db.byName.get(name);
  const bTi = B_env.db.byName.get(name);
  if (aTi == null || bTi == null) {
    console.log(`${name}: missing in envelope path`);
    continue;
  }
  const envChanges = diff(inlineTop(A_env.db, A_env.records, aTi), inlineTop(B_env.db, B_env.records, bTi));
  const dumpChanges = diff(
    new DumpAdapter(A_dump).typeByName(name)!,
    new DumpAdapter(B_dump).typeByName(name)!,
  );

  const envComp = composition(envChanges);
  const dumpComp = composition(dumpChanges);
  const compEqual =
    envComp.size === dumpComp.size &&
    [...envComp.entries()].every(([k, v]) => dumpComp.get(k) === v);

  console.log(`${name}: envelope=${envChanges.length} dump=${dumpChanges.length} ` +
    `${compEqual ? "composition MATCH" : "composition DIFFERS"}`);
  if (!compEqual) {
    allAgree = false;
    console.log(`  envelope: ${JSON.stringify(Object.fromEntries(envComp))}`);
    console.log(`  dump:     ${JSON.stringify(Object.fromEntries(dumpComp))}`);
    // first few path-level differences for triage
    const envPaths = new Map(envChanges.map((c) => [`${c.kind}:${c.path}`, c]));
    const dumpPaths = new Map(dumpChanges.map((c) => [`${c.kind}:${c.path}`, c]));
    let shown = 0;
    for (const [key, c] of envPaths) {
      if (!dumpPaths.has(key) && shown < 6) {
        console.log(`  env-only: ${key} (${c.fromType ?? ""}→${c.toType ?? ""})`);
        shown++;
      }
    }
    shown = 0;
    for (const [key, c] of dumpPaths) {
      if (!envPaths.has(key) && shown < 6) {
        console.log(`  dump-only: ${key} (${c.fromType ?? ""}→${c.toType ?? ""})`);
        shown++;
      }
    }
  }
}

// true composition of _KPRCB for the doc correction
const kprcbEnv = diff(
  inlineTop(A_env.db, A_env.records, A_env.db.byName.get("_KPRCB")!),
  inlineTop(B_env.db, B_env.records, B_env.db.byName.get("_KPRCB")!),
);
console.log(`\n_KPRCB true composition (envelope path): ` +
  JSON.stringify(Object.fromEntries(composition(kprcbEnv))));

console.log(`\n[cross-validation] ${allAgree ? "PATHS AGREE — adapter faithful" : "PATHS DIFFER — triage above"}`);
process.exit(allAgree ? 0 : 1);
