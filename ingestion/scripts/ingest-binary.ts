import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { forceIpv4IfRequested } from "../src/net/ipv4.js";
import { SymsrvClient, peUrl, pdbUrl, PDB_NAME_BY_BINARY, ArtifactUnavailableError } from "../src/symsrv/symsrv.js";
import { parsePdbDebugEntry, peMachineType } from "../src/probe/pe-debug-dir.js";
import { fetchBinaryEntries, resolveBinary, type BinaryFileCandidate } from "../src/discovery/multibinary.js";
import { BundleStore } from "../src/storage/store.js";
import { flattenAll } from "../src/flatten/flatten.js";
import { vergilize } from "../src/vergilize/vergilize.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";
import { envelopeDecision } from "../src/envelope-guard.js";
import { buildDumpDocument } from "../src/storage/dump.js";
import { RENDER_ARTIFACTS, RENDERER_VERSION } from "@dante/shared";
import type { PdbEnvelope } from "@dante/shared";
import { compareVersions } from "@dante/shared";

/**
 * Ingests a non-ntoskrnl binary (netio.sys, fltmgr.sys, win32k.sys,
 * ci.dll).
 *
 * Unlike ntoskrnl (which changes with every OS build), these binaries ship
 * ~80-130 unique files across the corpus. This script:
 *
 *   1. fetches winbindex for the binary
 *   2. resolves OS-build → file (inheritance, like the timeline index)
 *   3. ingests each UNIQUE file (dumps keyed by the FILE's version)
 *   4. writes the OS-build → file mapping for the worker
 *
 * Dumps are published to the same BundleStore; index entries carry the
 * binary name and the file's version as buildnumber. The mapping artifact
 * (data/store/binary-maps/<binary>.json) lets the API resolve an OS build
 * to the file in effect.
 *
 * Usage: tsx scripts/ingest-binary.ts --binary netio.sys [--arch arm64] [--limit N]
 */

forceIpv4IfRequested();

const ROOT = join(import.meta.dirname, "..", "..");
const STORE_DIR = join(ROOT, "data", "store");
const CACHE = join(ROOT, "data", "pdb-cache");
const MAPS_DIR = join(STORE_DIR, "binary-maps");
const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "release", "dante-pdb");
const DEBUG_CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");

/**
 * Downloads a binary's PE from msdl. Entries with a known image size have
 * one canonical URL; MSU-indexed entries (delta files) only bound it — the
 * page-aligned candidates are probed in descending order until one answers
 * with a body (winbindex's own UI does the same; usually one of the first
 * is correct). Every miss is a plain msdl 404.
 */
async function fetchPe(
  client: SymsrvClient,
  binary: string,
  file: BinaryFileCandidate,
): Promise<Uint8Array> {
  if (file.virtualSize != null) {
    return client.get(peUrl(binary, file.peTimestamp, file.virtualSize));
  }
  const candidates = file.virtualSizeCandidates ?? [];
  let lastUrl = "";
  for (const vs of candidates) {
    const url = peUrl(binary, file.peTimestamp, vs);
    try {
      const bytes = await client.get(url);
      if (bytes.byteLength > 0) return bytes;
      lastUrl = url;
    } catch (e) {
      if (e instanceof ArtifactUnavailableError) {
        lastUrl = url;
        continue;
      }
      throw e;
    }
  }
  throw new ArtifactUnavailableError(
    lastUrl || `msdl candidates exhausted (${candidates.length})`,
    404,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const binaryIdx = args.indexOf("--binary");
  const binary = binaryIdx >= 0 ? args[binaryIdx + 1]! : "";
  if (!binary || binary === "ntoskrnl.exe") {
    console.error("usage: ingest-binary.ts --binary <name.sys> [--limit N]");
    console.error("  ntoskrnl.exe uses ingest.ts; this script is for other binaries");
    process.exit(1);
  }
  const limit = Number(args[args.indexOf("--limit") + 1] ?? 5);
  const archIdx = args.indexOf("--arch");
  const archRaw = archIdx >= 0 ? args[archIdx + 1] : undefined;
  const arch = archRaw === "arm64" ? "arm64" : "x64";
  if (archRaw != null && archRaw !== arch) {
    console.error(`unsupported arch "${archRaw}" (x64 | arm64)`);
    process.exit(1);
  }

  const cli = existsSync(CLI) ? CLI : DEBUG_CLI;
  if (!existsSync(cli)) {
    console.error("Rust CLI not built — run cargo build --release in rust-cli/");
    process.exit(1);
  }

  // corpus OS builds (sorted ascending)
  const storeIndex = JSON.parse(readFileSync(join(STORE_DIR, "index.json"), "utf8")) as {
    builds: Array<{ buildnumber: string; family: string; osname: string }>;
  };
  const corpusBuilds = storeIndex.builds
    .map((b) => b.buildnumber)
    .sort((a, b) => compareVersions(a, b));
  const familyOf = new Map(storeIndex.builds.map((b) => [b.buildnumber, { family: b.family, osname: b.osname }]));

  // resolve the binary's files
  console.log(`[ingest-binary] ${binary} ${arch}: resolving winbindex...`);
  const raw = await fetchBinaryEntries(binary, arch);
  const resolution = resolveBinary(binary, raw, corpusBuilds, arch);
  console.log(
    `[ingest-binary] ${binary} ${arch}: ${resolution.files.length} unique file(s) covering ` +
    `${resolution.osBuildToFile.size}/${corpusBuilds.length} OS builds ` +
    `(${resolution.uncovered.length} before first appearance)`,
  );

  // write the OS-build → file mapping (per arch, like every corpus dimension)
  mkdirSync(MAPS_DIR, { recursive: true });
  const mapping: Record<string, string> = {};
  for (const [osBuild, file] of resolution.osBuildToFile) {
    mapping[osBuild] = file.fileVersion;
  }
  writeFileSync(
    join(MAPS_DIR, `${binary}-${arch}.json`),
    JSON.stringify({ binary, arch, updated: new Date().toISOString(), osBuildToFile: mapping }, null, 1) + "\n",
  );
  console.log(`[ingest-binary] ${binary} ${arch}: mapping written (${Object.keys(mapping).length} entries)`);

  // ingest unique files
  const store = new BundleStore(STORE_DIR);
  const client = new SymsrvClient({ maxBytes: 2_000_000_000, maxMs: 30 * 60_000, maxAttempts: 3 });
  let published = 0;

  for (const file of resolution.files) {
    if (published >= limit) break;

    const version = file.fileVersion;
    const existingHash = store.hashOf(binary, arch, version);
    const storedRv = store.rendererVersionOf(binary, arch, version);
    if (existingHash && storedRv === RENDERER_VERSION) {
      console.log(`[ingest-binary] ${binary} ${version}: already published, skipping`);
      continue;
    }

    try {
      const at0 = performance.now();

      // download PE + PDB
      let pdb: Uint8Array;
      let pdbAgeMsdl: number | undefined;
      let peMachine: number | undefined;
      const pdbPath = join(CACHE, `${file.sha256.slice(0, 12)}.pdb`);
      if (existsSync(pdbPath)) {
        pdb = new Uint8Array(readFileSync(pdbPath));
      } else {
        console.log(`[ingest-binary] ${binary} ${version}: downloading PE+PDB...`);
        const pe = await fetchPe(client, binary, file);
        try { peMachine = peMachineType(pe); } catch { peMachine = undefined; }
        if (pe.byteLength === 0) {
          throw new ArtifactUnavailableError(peUrl(binary, file.peTimestamp, file.virtualSize ?? 0), 200);
        }
        const dbg = parsePdbDebugEntry(pe);
        pdb = await client.get(pdbUrl(dbg.pdbName, dbg.guid, dbg.age));
        pdbAgeMsdl = dbg.age;
        // architecture identity: a wrong-arch PE poisons the namespace with
        // foreign layouts (observed on msdl for a band of kernel LCUs)
        if (peMachine != null && arch === "x64" && peMachine !== 0x8664) {
          throw new Error(`STANDING ALARM: PE machine 0x${peMachine.toString(16)} is not x64 — wrong-arch binary served for ${version}; quarantining`);
        }
        writeFileSync(pdbPath, pdb);
      }

      // parse
      const res = spawnSync(cli, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
      if (res.status !== 0) {
        console.error(`[ingest-binary] ${binary} ${version}: CLI failed — ${res.stderr.toString().slice(0, 200)}`);
        continue;
      }
      const envelope: PdbEnvelope = JSON.parse(res.stdout.toString());

      // envelope class: an empty decode is a failure; a symbols-only PDB
      // (netio.sys, ci.dll) is a valid build and publishes as today.
      const envDecision = envelopeDecision(envelope);
      if (envDecision.action === "fail") {
        console.error(`[ingest-binary] ${binary} ${version}: ${envDecision.detail} — refusing`);
        continue;
      }
      if (envDecision.action === "symbols-only") {
        console.log(`[ingest-binary] ${binary} ${version}: ${envDecision.notice}`);
      }

      // flatten
      const flat = flattenAll(vergilize(envelope), envelope);

      // invariants
      const report = checkInvariants(envelope, new Set(), flat);
      if (!reportIsClean(report)) {
        console.error(`[ingest-binary] ${binary} ${version}: invariants failed — ${JSON.stringify(report.violations).slice(0, 200)}`);
        continue;
      }

      // render (family/osname from the first OS build this file covers)
      const firstOsBuild = file.osBuilds.find((b) => familyOf.has(b)) ?? "";
      const meta = familyOf.get(firstOsBuild) ?? { family: "", osname: "" };
      const doc = buildDumpDocument(envelope, {
        binary,
        family: meta.family,
        osname: meta.osname,
        buildnumber: version,
        arch,
        timestamp: file.peTimestamp,
        pdbName: PDB_NAME_BY_BINARY[binary],
        pdbAgeMsdl: pdbAgeMsdl,
        peMachine,
        sizeOfImage: file.virtualSize ?? undefined,
        peSha256: file.sha256,
      }, 0, flat);

      // render artifacts check
      const dirty = doc.types
        .map((t) => {
          const hit = RENDER_ARTIFACTS.find((a) => t.cSource.includes(a));
          return hit ? `${t.name}: ${hit}` : null;
        })
        .filter((x): x is string => x != null);
      if (dirty.length > 0) {
        console.error(`[ingest-binary] ${binary} ${version}: ${dirty.length} render artifacts — refusing`);
        continue;
      }

      // publish
      const { action } = store.publish(doc);
      if (action !== "skipped") published++;
      const ms = performance.now() - at0;
      console.log(
        `[ingest-binary] ${binary} ${version}: ${action} — ` +
        `${doc.types.length} types, ${doc.symbols.length} symbols, ` +
        `hash ${doc.buildHash.slice(0, 12)}, ${(ms / 1000).toFixed(1)}s`,
      );
    } catch (e) {
      if (e instanceof ArtifactUnavailableError) {
        console.warn(`[ingest-binary] ${binary} ${version}: unavailable — ${e.message.slice(0, 120)}`);
        continue;
      }
      console.error(`[ingest-binary] ${binary} ${version}: FAILED — ${(e as Error).message.slice(0, 200)}`);
    }
  }

  console.log(`[ingest-binary] ${binary}: done — ${published} file(s) ingested`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
