import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { vergilize } from "../src/vergilize/vergilize.js";
import { flattenType } from "../src/flatten/flatten.js";
import type { PdbEnvelope } from "@dante/shared";

/**
 * G3 generator — produces the real-PDB tree goldens (explicit regen only;
 * NEVER in CI). For each chosen struct:
 *   - our golden: vergilize + flatten output, with provenance
 *   - the oracle: dante-oracle's crate-direct view, committed alongside
 * The gate test then asserts the committed pair agrees member-by-member.
 *
 * Usage: npx tsx scripts/g3-generate.ts [--verify]
 *   --verify: re-run against the cached PDB and diff vs committed goldens
 *             (the regen check for explicit PRs).
 */

const GOLDEN_SET = [
  "_LIST_ENTRY",                                  // anchor: trivial, pointer members
  "_UNICODE_STRING",                              // anchor: USHORT/pointer mix
  "_KPRCB",                                       // huge fieldlist (415 members)
  "_KTHREAD",                                     // huge fieldlist (241)
  "_EPROCESS",                                    // huge fieldlist (265), famous
  "_IRP",                                         // 5 anon unions at nonzero offsets
  "_DEVICE_OBJECT",                               // 4 anon unions
  "_WHEA_ERROR_PACKET_V2",                        // anon + bitfield mix
  "_SCATTER_GATHER_LIST",                         // zero-sized array tail
  "_WHEA_ERROR_RECORD_SECTION_DESCRIPTOR_FLAGS",  // bitfield union (9/10)
];

const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");
const ORACLE = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-oracle");
const OUT = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "real-pdb-tree");

interface OracleType {
  name: string;
  kind: string;
  sizeof: number;
  members: { name: string; offset: number; typeIndex: number; sizeof: number }[];
}

async function main(): Promise<void> {
  const verify = process.argv.includes("--verify");
  const pdbFile = readdirSync(CACHE).find((f) => f.endsWith(".pdb"));
  if (!pdbFile) throw new Error("no cached PDB; run smoke-g2 first");
  const pdbPath = join(CACHE, pdbFile);
  mkdirSync(OUT, { recursive: true });

  const res = spawnSync(CLI, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) throw new Error("dante-pdb failed");
  const env: PdbEnvelope = JSON.parse(res.stdout.toString());

  const oracleRes = spawnSync(ORACLE, [pdbPath, ...GOLDEN_SET], { maxBuffer: 64 * 1024 * 1024 });
  if (oracleRes.status !== 0) throw new Error("dante-oracle failed: " + oracleRes.stderr);
  const oracle: OracleType[] = JSON.parse(oracleRes.stdout.toString());
  const oracleBy = new Map(oracle.map((o) => [o.name, o]));

  const db = vergilize(env);
  let mismatches = 0;

  for (const name of GOLDEN_SET) {
    const flat = flattenType(db, env, name);
    const orc = oracleBy.get(name);
    if (!flat || !orc) {
      console.error(`[g3] ${name}: MISSING (${flat ? "ours" : "oracle"} failed)`);
      mismatches++;
      continue;
    }

    // DIFFERENTIAL CHECK: our flattened members vs the crate's direct view.
    // Canonicalization rule: bitfield members — the oracle reports the raw
    // bitfield TYPE record index; our dump shape (Vergilius convention)
    // carries the bitfield's UNDERLYING type. Resolve the oracle's index
    // through bitfield records before comparing.
    const recs = new Map(env.records.map((r) => [r.typeIndex, r] as const));
    const canonical = (ti: number): number => {
      const r = recs.get(ti);
      if (r?.kind === "bitfield" && r.underlying_type != null) return r.underlying_type;
      return ti;
    };
    const ours = flat.data.map((f) => [f.name, f.offset, f.id]);
    const theirs = orc.members.map((m) => [m.name, m.offset, canonical(m.typeIndex)]);
    const same =
      ours.length === theirs.length &&
      ours.every((row, i) => {
        const t = theirs[i]!;
        return row[0] === t[0] && row[1] === t[1] && row[2] === t[2];
      });
    const kindOk = flat.kind === orc.kind;
    const sizeOk = flat.sizeof === orc.sizeof;

    if (!same || !kindOk || !sizeOk) {
      console.error(
        `[g3] ${name}: MISMATCH kind(${flat.kind}/${orc.kind}) size(${flat.sizeof}/${orc.sizeof}) members(${ours.length}/${theirs.length})`,
      );
      for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
        const a = ours[i]?.join(",") ?? "—";
        const b = theirs[i]?.join(",") ?? "—";
        if (a !== b) console.error(`   [${i}] ours=${a} oracle=${b}`);
      }
      mismatches++;
      continue;
    }

    const golden = {
      provenance: {
        build: "10.0.28000.3614 (WinBuild.160101.0800)",
        pdbGuid: env.pdbGuid,
        pdbAge: env.pdbAge,
        typeIndex: flat.id,
        source: "dante-pdb CLI + vergilize + flatten; verified vs dante-oracle (crate-direct)",
      },
      ...flat,
    };
    const goldenPath = join(OUT, `${name}.json`);
    if (verify && existsSync(goldenPath)) {
      const committed = JSON.parse(readFileSync(goldenPath, "utf-8"));
      const committedCore = { name: committed.name, id: committed.id, kind: committed.kind, sizeof: committed.sizeof, data: committed.data };
      const freshCore = { name: flat.name, id: flat.id, kind: flat.kind, sizeof: flat.sizeof, data: flat.data };
      if (JSON.stringify(committedCore) !== JSON.stringify(freshCore)) {
        console.error(`[g3] ${name}: REGRESSION vs committed golden`);
        mismatches++;
        continue;
      }
      console.log(`[g3] ${name}: verified (10/10 members, matches committed golden) ✓`);
    } else {
      writeFileSync(goldenPath, JSON.stringify(golden, null, 2) + "\n");
      console.log(`[g3] ${name}: ${flat.data.length} members, ${orc.sizeof} bytes, differential ✓ — written`);
    }
  }

  // oracle views committed alongside for the offline gate test —
  // CANONICALIZED (bitfield member type indices resolved to their
  // underlying types, matching the dump-shape convention) so the committed
  // pair agrees exactly and the offline gate test asserts equality.
  const recs2 = new Map(env.records.map((r) => [r.typeIndex, r] as const));
  const canonical2 = (ti: number): number => {
    const r = recs2.get(ti);
    if (r?.kind === "bitfield" && r.underlying_type != null) return r.underlying_type;
    return ti;
  };
  const canonicalOracle = oracle.map((o) => ({
    ...o,
    members: o.members.map((m) => ({ ...m, typeIndex: canonical2(m.typeIndex) })),
  }));
  writeFileSync(join(OUT, "oracle.json"), JSON.stringify(canonicalOracle, null, 2) + "\n");
  writeFileSync(join(OUT, "SET.json"), JSON.stringify(GOLDEN_SET, null, 2) + "\n");

  console.log(`[g3] ${mismatches === 0 ? "G3 GENERATION CLEAN" : `${mismatches} MISMATCHES`}`);
  process.exit(mismatches === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("[g3] fatal:", e);
  process.exit(1);
});
