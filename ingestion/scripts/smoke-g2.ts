import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SymsrvClient, pdbUrl } from "../src/symsrv/symsrv.js";
import { parsePdbDebugEntry } from "../src/probe/pe-debug-dir.js";
import { peUrl } from "../src/symsrv/symsrv.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";
import type { PdbEnvelope } from "@dante/shared";

/**
 * G2 — real-PDB smoke. Runs dante-pdb on ONE FULL ntoskrnl PDB (no slices),
 * then enforces:
 *   - record-count BAND: |emitted - declared| within tolerance (the crate
 *     may synthesize/primitive-map records)
 *   - zero unexplained unknown records
 *   - full invariants (the standing G4 checks) over the envelope
 *   - famous-type spot checks
 *
 * Usage: npx tsx scripts/smoke-g2.ts [version]
 * Default version: the newest winbindex x64 ntoskrnl entry.
 */

const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");
const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");

async function main(): Promise<void> {
  const wanted = process.argv[2];
  mkdirSync(CACHE, { recursive: true });

  // Obtain the PDB: winbindex → PE → debug dir → GUID+age → symsrv PDB
  const { fetchNtoskrnlEntries } = await import("../src/discovery/winbindex.js");
  const builds = await fetchNtoskrnlEntries("x64");
  const build = wanted ? builds.find((b) => b.version.startsWith(wanted)) : builds[0];
  if (!build) throw new Error(`no winbindex entry for ${wanted ?? "newest"}`);

  const client = new SymsrvClient();
  const pdbPath = join(CACHE, `${build.sha256.slice(0, 12)}.pdb`);

  if (!existsSync(pdbPath)) {
    console.log(`[g2] downloading PE ${build.version} ...`);
    if (build.virtualSize == null) throw new Error(`MSU entry, no size: ${build.version}`);
    const pe = await client.get(peUrl("ntoskrnl.exe", build.peTimestamp, build.virtualSize));
    const entry = parsePdbDebugEntry(pe);
    console.log(`[g2] PDB: ${entry.pdbName} GUID ${entry.guid} age ${entry.age}`);
    console.log(`[g2] downloading PDB ...`);
    const pdb = await client.get(pdbUrl(entry.pdbName, entry.guid, entry.age));
    writeFileSync(pdbPath, pdb);
  } else {
    console.log(`[g2] using cached PDB for ${build.version}`);
  }

  // Run the CLI on the FULL PDB
  console.log(`[g2] running dante-pdb ...`);
  const res = spawnSync(CLI, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) {
    console.error(`[g2] CLI failed: ${res.stderr}`);
    process.exit(1);
  }
  const envelope: PdbEnvelope = JSON.parse(res.stdout.toString("utf-8"));
  console.log(`[g2] stderr summary: ${res.stderr.toString("utf-8").trim()}`);

  // 1. record-count band
  const emitted = envelope.records.length;
  const declared = envelope.declaredTypeCount;
  const band = Math.max(64, Math.ceil(declared * 0.1));
  const inBand = Math.abs(emitted - declared) <= band;
  console.log(
    `[g2] records: ${emitted} emitted / ${declared} declared (band ±${band}) ${inBand ? "✓" : "✗"}`,
  );

  // 2. invariants (incl. zero unexplained unknowns)
  const report = checkInvariants(envelope);
  const clean = reportIsClean(report);
  const violationCount =
    report.violations.danglingTypeRefs.length +
    report.violations.fieldExtentExceedsSizeof.length +
    report.violations.ordinalGaps.length +
    report.violations.unexplainedUnknowns.length +
    report.violations.unionOffsetsOutside.length;
  console.log(
    `[g2] invariants: aggregates=${report.aggregates} members=${report.fieldlistMembers} ` +
      `publics=${report.publicSymbols} violations=${violationCount} ` +
      `${clean ? "✓" : "✗"}`,
  );
  if (!clean) {
    const v = report.violations;
    console.log(`[g2]   dangling=${v.danglingTypeRefs.length} extent=${v.fieldExtentExceedsSizeof.length} ` +
      `ordinals=${v.ordinalGaps.length} unknowns=${v.unexplainedUnknowns.length} unionOff=${v.unionOffsetsOutside.length}`);
    // full detail to a file for triage
    writeFileSync(join(CACHE, "g2-violations.json"), JSON.stringify(report.violations, null, 2));
  }

  // 3. famous-type spot checks
  const { vergilize } = await import("../src/vergilize/vergilize.js");
  const db = vergilize(envelope);
  const checks: [string, (n: any) => boolean][] = [
    ["_LIST_ENTRY", (n) => n.fields.length === 2 && n.fields[0].name === "Flink"],
    ["_KPROCESS", (n) => n.fields.length > 40],
    ["_EPROCESS", (n) => n.fields.length > 100],
  ];
  let spots = 0;
  for (const [name, ok] of checks) {
    const ti = db.byName.get(name);
    const node = ti != null ? db.nodes.get(ti) : undefined;
    if (node && ok(node)) {
      spots++;
      console.log(`[g2]   ${name}: ✓ (${node.fields.length} fields)`);
    } else {
      console.log(`[g2]   ${name}: ✗ (${node ? node.fields.length + " fields" : "missing"})`);
    }
  }

  const passed = inBand && clean && spots === checks.length;
  console.log(`[g2] ${passed ? "G2 PASS" : "G2 FAIL"}`);
  process.exit(passed ? 0 : 1);
}

main().catch((e) => {
  console.error("[g2] fatal:", e);
  process.exit(1);
});
