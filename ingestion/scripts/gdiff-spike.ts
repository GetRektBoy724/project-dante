import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { vergilize, type TypeNode, type VergilizedDb } from "../src/vergilize/vergilize.js";
import { diff, ChangeKind } from "../src/diff/TypeDiffer.js";
import { diffSymbols } from "../src/diff/SymbolDiffer.js";
import type { PdbEnvelope, Record } from "@dante/shared";

/**
 * G-DIFF spike — the acceptance gate for diff-in-v1. Diffs two ADJACENT
 * real builds over the volatile kernel structs (_EPROCESS, _KPROCESS,
 * _KTHREAD, _KPRCB, _IRP) plus the full symbol presence set, and prints the
 * results for HAND INSPECTION. The decision rule (from the plan): if
 * member-list alignment survives real data — diffs read as plausible
 * field-level changes, not name-matching noise — diff ships in v1.
 *
 * Usage: npx tsx scripts/gdiff-spike.ts [olderVersion] [newerVersion]
 *   defaults: the two newest adjacent cached builds.
 */

const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");

const WATCHED = ["_EPROCESS", "_KPROCESS", "_KTHREAD", "_KPRCB", "_IRP", "_LIST_ENTRY"];

interface TypeLike {
  kind: string;
  name: string | null;
  sizeof?: number;
  fields?: { name: string | null; offset: number; bitfieldWidth?: number; type: TypeLike }[];
  constants?: { name: string; value: number | bigint }[];
  targetType?: TypeLike | null;
  element?: TypeLike | null;
  count?: number | null;
  base?: string;
}

/** Adapter: vergilized tree + envelope records → the differ's TypeLike. */
function toTypeLike(
  db: VergilizedDb,
  records: Map<number, Record>,
  ti: number,
  depth = 0,
): TypeLike {
  const rec = records.get(ti);
  const node = db.nodes.get(ti);
  if (depth > 24) return { kind: "base", name: "…" };

  // chase modifiers and forward-decl wrappers to their target BEFORE any
  // name/index comparison — a shifted TPI index is never a semantic change
  if (rec && rec.kind === "modifier" && rec.underlying_type != null) {
    return toTypeLike(db, records, rec.underlying_type, depth + 1);
  }
  if (rec && rec.kind !== "fieldlist" && rec.forwardDecl && rec.name) {
    const defTi = db.byName.get(rec.name);
    if (defTi != null) return toTypeLike(db, records, defTi, depth + 1);
  }

  if (node && (node.kind === "struct" || node.kind === "union")) {
    // named aggregates become REF nodes (the structural cycle cut)
    if (node.name) {
      return { kind: "ref", name: node.name, base: node.kind, fields: [] };
    }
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
    return {
      kind: "enum",
      name: node.name,
      constants: node.constants ?? [],
      fields: [],
    };
  }
  if (rec?.kind === "pointer") {
    const target = rec.underlying_type ?? 0;
    const targetNode = db.nodes.get(target);
    if (targetNode && (targetNode.kind === "struct" || targetNode.kind === "union") && targetNode.name) {
      return { kind: "pointer", name: null, targetType: { kind: "ref", name: targetNode.name, base: targetNode.kind, fields: [] } };
    }
    return { kind: "pointer", name: null, targetType: toTypeLike(db, records, target, depth + 1) };
  }
  if (rec?.kind === "array") {
    const el = rec.underlying_type ?? 0;
    const dims = (rec.data ?? []).map(Number);
    return {
      kind: "array",
      name: null,
      element: toTypeLike(db, records, el, depth + 1),
      count: dims.length > 0 ? dims[0] : 0,
    };
  }
  if (rec?.kind === "bitfield") {
    return { kind: "base", name: `bf:${rec.underlying_type}` };
  }
  if (rec?.name) return { kind: "base", name: rec.name };
  return { kind: "base", name: `t${ti}` };
}

function loadEnvelope(pdbPath: string): { env: PdbEnvelope; db: VergilizedDb; records: Map<number, Record> } {
  const res = spawnSync(CLI, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) throw new Error("CLI failed on " + pdbPath);
  const env: PdbEnvelope = JSON.parse(res.stdout.toString());
  const db = vergilize(env);
  const records = new Map(env.records.map((r) => [r.typeIndex, r] as const));
  return { env, db, records };
}

async function main(): Promise<void> {
  // cached PDBs are named by sha prefix; the ingest order (newest first) is
  // tracked in the store index — use the manifest versions from data/store
  const { readFileSync, existsSync } = await import("node:fs");
  const STORE = join(import.meta.dirname, "..", "..", "data", "store", "index.json");
  const idx = JSON.parse(readFileSync(STORE, "utf-8"));
  const builds = idx.builds.map((b: { buildnumber: string }) => b.buildnumber);
  const [newerV, olderV] = (process.argv[2] && process.argv[3])
    ? [process.argv[3], process.argv[2]]
    : [builds[0], builds[1]];

  // find cached PDBs by matching dump content: rerun from envelopes via the
  // size-spike artifacts if present; else re-derive from the cache by GUID.
  // Simplest robust path: run ingest's cache mapping — the PDB cache files
  // are sha-prefixed; the registry maps version → sha.
  const REG = join(import.meta.dirname, "..", "..", "data", "known-builds.json");
  const reg = JSON.parse(readFileSync(REG, "utf-8"));
  const shaOf = (v: string) =>
    reg.builds.find((b: { version: string }) => b.version.split(" ")[0] === v)?.sha256;

  const olderPdb = join(CACHE, `${shaOf(olderV).slice(0, 12)}.pdb`);
  const newerPdb = join(CACHE, `${shaOf(newerV).slice(0, 12)}.pdb`);
  if (!existsSync(olderPdb) || !existsSync(newerPdb)) {
    throw new Error(`cached PDBs not found for ${olderV}/${newerV}`);
  }

  console.log(`[gdiff] ${olderV} → ${newerV}\n`);
  const A = loadEnvelope(olderPdb);
  const B = loadEnvelope(newerPdb);

  // ---- Type diffs over watched structs ----
  let totalChanges = 0;
  let noisyChanges = 0; // type-identity churn on unchanged members
  for (const name of WATCHED) {
    const aTi = A.db.byName.get(name);
    const bTi = B.db.byName.get(name);
    if (aTi == null || bTi == null) {
      console.log(`${name}: MISSING in one build (${aTi == null ? "older" : "newer"})`);
      continue;
    }
    // top-level: full inline (fields with refs inside)
    const a = inlineTop(A.db, A.records, aTi);
    const b = inlineTop(B.db, B.records, bTi);
    const changes = diff(a, b);
    totalChanges += changes.length;
    noisyChanges += changes.filter(
      (c) => c.kind === "TYPE_CHANGED" && c.path.includes(".") === false && !c.detail,
    ).length;
    if (changes.length === 0) {
      console.log(`${name}: no changes`);
      continue;
    }
    console.log(`${name}: ${changes.length} change(s)`);
    for (const c of changes.slice(0, 12)) {
      const extra = c.kind === ChangeKind.MOVED
        ? ` (+${c.offsetDelta})`
        : c.kind === "ADDED" || c.kind === "REMOVED"
          ? ""
          : ` ${c.fromType} → ${c.toType}`;
      console.log(`   ${c.kind} ${c.path}${extra}`);
    }
    if (changes.length > 12) console.log(`   … +${changes.length - 12} more`);
    console.log();
  }

  // ---- Whole-corpus type presence diff (how many types added/removed) ----
  const aNames = new Set(A.db.byName.keys());
  const bNames = new Set(B.db.byName.keys());
  const addedTypes = [...bNames].filter((n) => !aNames.has(n));
  const removedTypes = [...aNames].filter((n) => !bNames.has(n));
  console.log(`[gdiff] type presence: +${addedTypes.length} added, -${removedTypes.length} removed ` +
    `(of ${aNames.size}/${bNames.size})`);
  for (const n of addedTypes.slice(0, 5)) console.log(`   + ${n}`);
  for (const n of removedTypes.slice(0, 5)) console.log(`   - ${n}`);

  // ---- Symbol presence diff ----
  const symChanges = diffSymbols(
    A.env.publics.map((p) => ({ name: p.name, rva: p.rva, section: Number(p.section) })),
    B.env.publics.map((p) => ({ name: p.name, rva: p.rva, section: Number(p.section) })),
  );
  console.log(`\n[gdiff] symbols: ${symChanges.length} presence changes ` +
    `(${A.env.publics.length} → ${B.env.publics.length})`);
  for (const c of symChanges.slice(0, 8)) {
    console.log(`   ${c.kind} ${c.name}${c.rva != null ? " @0x" + c.rva.toString(16) : ""}`);
  }
  if (symChanges.length > 8) console.log(`   … +${symChanges.length - 8} more`);

  console.log(`\n[gdiff] verdict inputs: ${totalChanges} field-level changes, ` +
    `${noisyChanges} suspected-noise`);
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

void readdirSync;
main().catch((e) => {
  console.error("[gdiff] fatal:", e);
  process.exit(1);
});
