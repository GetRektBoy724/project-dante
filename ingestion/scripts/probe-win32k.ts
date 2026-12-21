import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forceIpv4IfRequested } from "../src/net/ipv4.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";
import { flattenAll } from "../src/flatten/flatten.js";
import { vergilize } from "../src/vergilize/vergilize.js";
import type { PdbEnvelope } from "@dante/shared";

/**
 * One-off probe: ingest a single failing win32k build and dump the FULL
 * invariants report plus the raw fieldlist records for every violated
 * typeIndex, so the skipped record at the gap can be identified by its
 * leaf kind on the actual byte stream.
 *
 * Usage: tsx scripts/probe-win32k.ts 10.0.22621.5766
 */

forceIpv4IfRequested();

const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = join(ROOT, "data", "pdb-cache");
const CLI = join(ROOT, "ingestion", "rust-cli", "target", "release", "dante-pdb");
const DEBUG_CLI = join(ROOT, "ingestion", "rust-cli", "target", "debug", "dante-pdb");
const cli = existsSync(CLI) ? CLI : DEBUG_CLI;

const version = process.argv[2] ?? "10.0.22621.5766";

const maps = JSON.parse(readFileSync(join(ROOT, "data", "store", "binary-maps", "win32k.sys-x64.json"), "utf-8")) as {
  osBuildToFile: Record<string, string>;
};
const fileVersion = maps.osBuildToFile[version];
if (!fileVersion) {
  console.error(`no win32k file mapped for OS build ${version}`);
  process.exit(1);
}
console.log(`OS build ${version} -> file ${fileVersion}`);

// resolve the file's PE identity fields from winbindex; the full corpus
// build list is required — resolveBinary only returns files referenced by
// the mapping, and a single build resolves almost nothing
const { fetchBinaryEntries, resolveBinary } = await import("../src/discovery/multibinary.js");
const raw = await fetchBinaryEntries("win32k.sys");
const storeIndex = JSON.parse(readFileSync(join(ROOT, "data", "store", "index.json"), "utf-8")) as {
  builds: Array<{ buildnumber: string }>;
};
const { compareVersions } = await import("@dante/shared");
const corpusBuilds = storeIndex.builds.map((b) => b.buildnumber).sort((a, b) => compareVersions(a, b));
const resolution = resolveBinary("win32k.sys", raw, corpusBuilds);
const candidate = resolution.osBuildToFile.get(version);
if (!candidate) {
  console.error(`OS build ${version} not covered by the win32k mapping`);
  process.exit(1);
}
console.log(`file ${candidate.fileVersion} (peTimestamp ${candidate.peTimestamp}, virtualSize ${candidate.virtualSize != null ? "0x" + candidate.virtualSize.toString(16) : "unknown — probing candidates"})`);

// download PE -> debug entry -> PDB (the same URLs the ingest script uses)
const { SymsrvClient, peUrl, pdbUrl } = await import("../src/symsrv/symsrv.js");
const { parsePdbDebugEntry } = await import("../src/probe/pe-debug-dir.js");
const client = new SymsrvClient();
let pe: Uint8Array | null = null;
if (candidate.virtualSize != null) {
  pe = await client.get(peUrl("win32k.sys", candidate.peTimestamp, candidate.virtualSize));
} else {
  for (const vs of candidate.virtualSizeCandidates ?? []) {
    try {
      pe = await client.get(peUrl("win32k.sys", candidate.peTimestamp, vs));
      console.log(`  probe hit: SizeOfImage 0x${vs.toString(16)}`);
      break;
    } catch { /* candidate miss */ }
  }
}
if (!pe) {
  console.error("no candidate URL answered");
  process.exit(1);
}
const dbg = parsePdbDebugEntry(pe);
console.log(`PDB: ${dbg.pdbName} guid=${dbg.guid} age=${dbg.age}`);

const pdbUrlStr = pdbUrl(dbg.pdbName, dbg.guid, dbg.age);
const pdbPath = join(CACHE, `${dbg.guid.toLowerCase()}${dbg.age}.pdb`);
if (!existsSync(pdbPath)) {
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(pdbPath, await client.get(pdbUrlStr));
}
console.log(`PDB cached at ${pdbPath}`);

const res = spawnSync(cli, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
if (res.status !== 0) {
  console.error("CLI failed:", res.stderr.toString().slice(0, 500));
  process.exit(1);
}
const envelope: PdbEnvelope = JSON.parse(res.stdout.toString());
console.log(`envelope: ${envelope.records.length} records, ${envelope.publics.length} publics`);

const flat = flattenAll(vergilize(envelope), envelope);
const report = checkInvariants(envelope, new Set(), flat);
console.log(`clean: ${reportIsClean(report)}`);
console.log(`violations: ${JSON.stringify(report.violations, null, 1).slice(0, 3000)}`);

// dump raw fieldlist records for the first violated typeIndexes
const byIndex = new Map(envelope.records.map((r) => [r.typeIndex, r]));
const violated = new Set<number>();
for (const v of report.violations.ordinalGaps) violated.add(v.typeIndex);

let dumped = 0;
for (const r of envelope.records) {
  if (!violated.has(r.typeIndex) || r.kind !== "fieldlist") continue;
  if (dumped >= 3) break;
  console.log(`\n=== fieldlist typeIndex=${r.typeIndex} (aggregate below) ===`);
  console.log(JSON.stringify(r.data, null, 1).slice(0, 2500));
  dumped++;
}

// also: the aggregate that owns each violated fieldlist (owner = the record
// whose index field points at it, if the shape carries it) — dump the first
for (const [i, r] of envelope.records.entries()) {
  if (dumped >= 4) break;
  if (r.kind === "union" && violated.has((r as { fieldlistIndex?: number }).fieldlistIndex ?? -1)) {
    console.log(`\n=== owning union typeIndex=${r.typeIndex} ===`);
    console.log(JSON.stringify(r, null, 1).slice(0, 1500));
    dumped++;
    break;
  }
}
