import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SymsrvClient, peUrl, pdbUrl, PDB_NAME_BY_BINARY, ArtifactUnavailableError } from "../src/symsrv/symsrv.js";
import { parsePdbDebugEntry, peMachineType } from "../src/probe/pe-debug-dir.js";
import { fetchNtoskrnlEntries, KnownBuildsRegistry, type BuildCandidate } from "../src/discovery/winbindex.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";
import { envelopeDecision } from "../src/envelope-guard.js";
import { vergilize } from "../src/vergilize/vergilize.js";
import { flattenAll } from "../src/flatten/flatten.js";
import { RENDER_ARTIFACTS } from "@dante/shared";
import { buildDumpDocument } from "../src/storage/dump.js";
import { BundleStore } from "../src/storage/store.js";
import { RENDERER_VERSION } from "@dante/shared";
import { forceIpv4IfRequested } from "../src/net/ipv4.js";
import type { PdbEnvelope } from "@dante/shared";

/**
 * The ingestion pipeline — the command the CI cron runs:
 *
 *   discovery (winbindex → registry) → msdl download (budgeted, cached)
 *   → dante-pdb (full TPI + publics) → standing invariants
 *   → vergilize + flatten + render → bundle store (append-only, dedupe)
 *
 * Standing alarms: unknown-leaf counter (fail on any unexplained unknown),
 * record-count band, invariants, and the append-only store's own guards.
 *
 * Usage: npx tsx scripts/ingest.ts [--limit N] [--from VERSION]
 *        --limit  ingest at most N new builds (default 2)
 *        --from   start from this version (default: newest)
 *        --rerender  re-derive builds already in the store (no downloads)
 */

const CLI = join(import.meta.dirname, "..", "rust-cli", "target", "release", "dante-pdb");
const DEBUG_CLI = join(import.meta.dirname, "..", "rust-cli", "target", "debug", "dante-pdb");

/**
 * Downloads ntoskrnl's PE from msdl. Entries with a known image size have
 * one canonical URL; MSU-indexed entries (delta files) only bound it — the
 * page-aligned candidates are probed in descending order until one answers
 * with a body.
 */
async function fetchNtPe(
  client: SymsrvClient,
  build: BuildCandidate,
): Promise<{ pe: Uint8Array; resolvedVirtualSize: number | null }> {
  if (build.virtualSize != null) {
    return {
      pe: await client.get(peUrl("ntoskrnl.exe", build.peTimestamp, build.virtualSize)),
      resolvedVirtualSize: null,
    };
  }
  let lastUrl = "";
  for (const vs of build.virtualSizeCandidates ?? []) {
    const url = peUrl("ntoskrnl.exe", build.peTimestamp, vs);
    try {
      const bytes = await client.get(url);
      if (bytes.byteLength > 0) return { pe: bytes, resolvedVirtualSize: vs };
      lastUrl = url;
    } catch (e) {
      if (e instanceof ArtifactUnavailableError) {
        lastUrl = url;
        continue;
      }
      throw e;
    }
  }
  throw new ArtifactUnavailableError(lastUrl, 404);
}
const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const REGISTRY = join(import.meta.dirname, "..", "..", "data", "known-builds.json");
const REGISTRY_ARM64 = join(import.meta.dirname, "..", "..", "data", "known-builds-arm64.json");

const BINARY = "ntoskrnl.exe";

interface IngestResult {
  version: string;
  action: "published" | "skipped" | "republished" | "failed" | "unavailable";
  detail?: string;
}

async function main(): Promise<void> {
  forceIpv4IfRequested();
  const args = process.argv.slice(2);
  const limit = Number(args[args.indexOf("--limit") + 1] ?? 2);
  const from = args.includes("--from") ? args[args.indexOf("--from") + 1] : undefined;
  const archIdx = args.indexOf("--arch");
  const ARCH = (archIdx >= 0 ? args[archIdx + 1] : "x64") as "x64" | "x86" | "arm64";

  const cli = existsSync(CLI) ? CLI : DEBUG_CLI;
  mkdirSync(CACHE, { recursive: true });

  // 1. Discovery: winbindex + append-only registry
  let builds: BuildCandidate[];
  try {
    builds = await fetchNtoskrnlEntries(ARCH);
    console.log(`[ingest] discovery: ${builds.length} ntoskrnl ${ARCH} builds from winbindex`);
  } catch (e) {
    console.warn(`[ingest] winbindex unreachable (${(e as Error).message}); falling back to registry`);
    builds = [] as BuildCandidate[];
  }
  const registry = new KnownBuildsRegistry(ARCH === "arm64" ? REGISTRY_ARM64 : REGISTRY);
  const { added } = registry.addAll(builds, "winbindex");
  registry.save();
  console.log(`[ingest] registry: ${registry.builds().length} known (+${added})`);

  // merge: registry entries not in current discovery (e.g. winbindex dark);
  // normalized to the discovery-candidate shape the pipeline consumes
  const byVersion = new Map<string, BuildCandidate>(
    registry.builds().map((b) => [
      // discovery candidates carry the clean four-part version; older
      // registry entries keep the raw "… (WinBuild…)" suffix — normalize
      // so the two sources dedupe by the same key
      b.version.split(" ")[0]!,
      {
        sha256: b.sha256, version: b.version.split(" ")[0]!,
        peTimestamp: b.peTimestamp, virtualSize: b.virtualSize,
        virtualSizeCandidates: b.virtualSizeCandidates ?? null, size: 0,
      },
    ]),
  );
  for (const b of builds) byVersion.set(b.version, b);
  let ordered = [...byVersion.values()].sort((a, b) => b.version.localeCompare(a.version));
  if (from) {
    const idx = ordered.findIndex((b) => b.version.startsWith(from));
    ordered = idx >= 0 ? ordered.slice(idx) : ordered;
  }

  // 2. Process builds until `limit` NEW dumps published
  const store = new BundleStore(STORE);
  // The defaults (10 min / 1GB per process) are the standing guard. A bulk
  // re-derivation raises them explicitly rather than editing the guard.
  const client = new SymsrvClient({
    maxBytes: Number(process.env.DANTE_BUDGET_BYTES ?? 1_000_000_000),
    maxMs: Number(process.env.DANTE_BUDGET_MS ?? 10 * 60_000),
    maxAttempts: 3,
  });

  // --rerender: re-derive existing builds only (no new downloads); used to
  // republish cSource after a renderer change
  if (args.includes("--rerender")) {
    const known = new Set(store.list()?.builds.map((b) => b.buildnumber) ?? []);
    ordered = ordered.filter((b) => known.has(b.version.split(" ")[0]!));
  }
  const results: IngestResult[] = [];
  let published = 0;
  // Per-phase timing: the pipeline's cost is dominated by exactly one stage
  // (downloads, on a re-derivation), but guessing which is how a run ends up
  // ten times slower than expected. Cheap to record, and it makes the
  // bottleneck a measurement instead of an argument.
  // Timings outlive the run: a driver that captures stdout discards it, and
  // the question "what is slow" deserves a file, not a memory.
  const timingFile = process.env.DANTE_TIMING_FILE;
  const emitTiming = (line: string): void => {
    if (!timingFile) return;
    try {
      appendFileSync(timingFile, line + "\n");
    } catch {
      // diagnostics must never fail an ingest
    }
  };

  const timings: Record<string, number> = {};
  const buildTimings: Array<{ version: string; total: number; phases: Record<string, number> }> = [];
  const storedMeta = new Map<string, NonNullable<ReturnType<BundleStore["list"]>>["builds"][number]>(
    (store.list()?.builds ?? []).map((b) => [b.buildnumber, b] as const),
  );

  for (const build of ordered) {
    if (published >= limit) break;

    const version = build.version.split(" ")[0]!;
    // dedupe: already in the store with this exact version?
    const existingHash = store.hashOf(BINARY, ARCH, version);
    const storedRv = store.rendererVersionOf(BINARY, ARCH, version);
    if (existingHash && storedRv === RENDERER_VERSION) {
      results.push({ version, action: "skipped", detail: "already published" });
      continue;
    }

    try {
      const at0 = performance.now();
      const phases: Record<string, number> = {};
      let last = at0;
      // per-phase DELTA, not timestamp: a cumulative record makes every later
      // phase look like it costs what the download already cost
      const lap = (name: string): void => {
        const now = performance.now();
        phases[name] = now - last;
        last = now;
      };
      // download (cached by content)
      const pdbPath = join(CACHE, `${build.sha256.slice(0, 12)}.pdb`);
      let sizeOfImage: number | null = build.virtualSize ?? null;
      let pdbAgeMsdl: number | undefined;
      let peMachine: number | undefined;
      if (!existsSync(pdbPath)) {
        // A re-derivation of a build already in the store does not need the
        // PE at all: the store recorded its PDB GUID and age, and the PE is
        // only fetched to discover exactly that. Skipping it halves the
        // download for every build in a corpus-wide re-derivation.
        const known = args.includes("--rerender") ? storedMeta.get(version) : undefined;
        let pdb: Uint8Array | null = null;
        if (known?.pdbGuid) {
          // The symbol path is {pdbName}/{RSDS GUID}{RSDS age}/{pdbName}. The
          // store's pdbAge comes from the PDB header, which is NOT the RSDS
          // age msdl indexes by (6 vs 1 on real builds), and the kernel PDB is
          // ntkrnlmp.pdb, not ntoskrnl.pdb. Try the shape Microsoft actually
          // publishes; a wrong guess is a cheap 404, not a wrong file.
          console.log(`[ingest] ${version}: downloading PDB from msdl (guid known)...`);
          for (const [name, age] of [["ntkrnlmp.pdb", 1], ["ntoskrnl.pdb", 1]] as const) {
            try {
              pdb = await client.get(pdbUrl(name, known.pdbGuid, age));
              pdbAgeMsdl = age;
              break;
            } catch (e) {
              if (!(e instanceof ArtifactUnavailableError)) throw e;
            }
          }
        }
        if (pdb == null) {
          console.log(`[ingest] ${version}: downloading PE+PDB from msdl...`);
          const { pe, resolvedVirtualSize } = await fetchNtPe(client, build);
          try { peMachine = peMachineType(pe); } catch { peMachine = undefined; }
          if (resolvedVirtualSize != null) {
            registry.backfillVirtualSize(build.sha256, resolvedVirtualSize);
            sizeOfImage = resolvedVirtualSize;
          }
          if (pe.byteLength === 0) {
            throw new ArtifactUnavailableError(
              peUrl("ntoskrnl.exe", build.peTimestamp, build.virtualSize ?? 0), 200,
            );
          }
          const entry = parsePdbDebugEntry(pe);
          pdb = await client.get(pdbUrl(entry.pdbName, entry.guid, entry.age));
          pdbAgeMsdl = entry.age;
        }
        writeFileSync(pdbPath, pdb);
      }
      lap("download");

      // standing alarm 0: architecture identity — the PE we downloaded must
      // match the namespace we are ingesting into. For a band of 1809→24H2
      // LCUs, BOTH arches' PEs reference the SAME PDB GUID, and msdl serves
      // ONE PDB per GUID whose content is one arch's (16 pairs arm-style,
      // 28 x64-style) — the mismatched side is quarantined, marked
      // misattributed in the index.
      //
      // Re-sourcing the missing arch's types was investigated and is
      // INFEASIBLE: the misattributed PE is genuinely its own arch (machine
      // header verified), the PDB it references is genuinely the other
      // arch's, and the missing arch's PDB exists under no reachable
      // identity — no other GUID in any winbindex dataset, and the retired
      // PE paths 404. Quarantine is the correct permanent treatment; these
      // builds are excluded from lists/timelines and flagged in /builds.
      if (peMachine != null && ARCH !== "arm64" && peMachine !== 0x8664) {
        results.push({
          version, action: "failed",
          detail: `STANDING ALARM: PE machine 0x${peMachine.toString(16)} is not x64 (0x8664) — msdl served a wrong-arch binary for ${version}; quarantining`,
        });
        continue;
      }
      if (peMachine != null && ARCH === "arm64" && peMachine !== 0xaa64) {
        results.push({
          version, action: "failed",
          detail: `STANDING ALARM: PE machine 0x${peMachine.toString(16)} is not ARM64 (0xaa64) — msdl served a wrong-arch binary for ${version}; quarantining`,
        });
        continue;
      }

      // parse
      const res = spawnSync(cli, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
      if (res.status !== 0) {
        results.push({ version, action: "failed", detail: "CLI failed: " + res.stderr.toString().slice(0, 200) });
        continue;
      }
      const envelope: PdbEnvelope = JSON.parse(res.stdout.toString());
      lap("parse");

      // envelope class: an empty decode is a failure; a symbols-only PDB
      // (netio.sys, ci.dll) is a valid build and publishes as today.
      const envDecision = envelopeDecision(envelope);
      if (envDecision.action === "fail") {
        results.push({ version, action: "failed", detail: envDecision.detail });
        continue;
      }
      if (envDecision.action === "symbols-only") {
        console.log(`[ingest] ${version}: ${envDecision.notice}`);
      }

      // vergilize + flatten is the pipeline's expensive pure function, and
      // both the invariant gate and the document build need its output.
      const flat = flattenAll(vergilize(envelope), envelope);
      lap("flatten");

      // standing alarm 1: unknown-leaf counter — any unexplained unknown fails
      const unknowns = envelope.records.filter((r) => r.kind === "unknown");
      if (unknowns.length > 0) {
        results.push({
          version, action: "failed",
          detail: `STANDING ALARM: ${unknowns.length} unknown leaves (crate staleness?) — refusing to ingest`,
        });
        continue;
      }

      // standing alarm 2: record-count band
      const band = Math.max(64, Math.ceil(envelope.declaredTypeCount * 0.1));
      if (Math.abs(envelope.records.length - envelope.declaredTypeCount) > band) {
        results.push({
          version, action: "failed",
          detail: `record count ${envelope.records.length} outside band of declared ${envelope.declaredTypeCount}`,
        });
        continue;
      }

      // standing alarm 3: invariants
      const report = checkInvariants(envelope, new Set(), flat);
      if (!reportIsClean(report)) {
        results.push({
          version, action: "failed",
          detail: `invariants failed: ${JSON.stringify(report.violations).slice(0, 200)}`,
        });
        continue;
      }

      lap("validate");

      // standing alarm 4: rendered C must be clean — an unresolved type,
      // an unsubstituted field placeholder, or an unparsed bitfield means
      // the renderer lost a real-PDB shape (the bug class G6 guards)
      const doc = buildDumpDocument(envelope, {
        binary: BINARY,
        family: "", osname: "",
        buildnumber: version, arch: ARCH,
        timestamp: build.peTimestamp,
        pdbName: PDB_NAME_BY_BINARY[BINARY],
        pdbAgeMsdl: pdbAgeMsdl,
        peMachine,
        sizeOfImage: sizeOfImage ?? undefined,
        peSha256: build.sha256,
      }, 0, flat);
      const dirty = doc.types
        .map((t) => {
          const hit = RENDER_ARTIFACTS.find((a) => t.cSource.includes(a));
          return hit ? `${t.name}: ${hit}` : null;
        })
        .filter((x): x is string => x != null);
      if (dirty.length > 0) {
        results.push({
          version, action: "failed",
          detail: `STANDING ALARM: ${dirty.length} types render with artifacts (${dirty.slice(0, 3).join(", ")}) — refusing to ingest`,
        });
        continue;
      }

      lap("render");

      // dump + publish (append-only)
      const { action } = store.publish(doc);
      lap("publish");
      results.push({
        version, action,
        detail: action === "skipped"
          ? "hash match — idempotent skip"
          : `${doc.types.length} types, ${doc.symbols.length} symbols, hash ${doc.buildHash.slice(0, 12)}`,
      });
      if (action !== "skipped") published++;
      const total = performance.now() - at0;
      for (const [name, ms] of Object.entries(phases)) timings[name] = (timings[name] ?? 0) + ms;
      buildTimings.push({ version, total, phases });
      const breakdown = Object.entries(phases)
        .map(([n, ms]) => `${n} ${ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`}`)
        .join(", ");
      console.log(`[ingest] ${version}: ${action} — ${results[results.length - 1]!.detail}`);
      console.log(`[timing] ${version}: ${(total / 1000).toFixed(1)}s (${breakdown})`);
      emitTiming([version, String(Math.round(total)), ...Object.entries(phases).map(([n, ms]) => `${n}=${Math.round(ms)}`)].join(","));
    } catch (e) {
      // The build exists in the index but msdl no longer serves it: record
      // it and carry on. Failing the run here would skip the mirror and the
      // deploy for every run that walks past one dead build.
      if (e instanceof ArtifactUnavailableError) {
        results.push({ version, action: "unavailable", detail: e.message.slice(0, 200) });
        console.warn(`[ingest] ${version}: unavailable — ${e.message.slice(0, 120)}`);
        continue;
      }
      results.push({ version, action: "failed", detail: (e as Error).message.slice(0, 200) });
      console.error(`[ingest] ${version}: FAILED — ${(e as Error).message.slice(0, 200)}`);
    }
  }

  if (buildTimings.length > 0) {
    const sum = (k: string): number => buildTimings.reduce((a, b) => a + (b.phases[k] ?? 0), 0);
    const total = buildTimings.reduce((a, b) => a + b.total, 0);
    const share = (k: string): string => `${((sum(k) / total) * 100).toFixed(0)}%`;
    const avg = total / buildTimings.length;
    console.log(
      `\n[timing] ${buildTimings.length} build(s): avg ${(avg / 1000).toFixed(1)}s/build, ` +
      `${(total / 60000).toFixed(1)}min total`,
    );
    for (const k of ["download", "parse", "flatten", "validate", "render", "publish"]) {
      if (!(k in timings)) continue;
      console.log(
        `[timing]   ${k.padEnd(9)} ${(timings[k]! / 1000).toFixed(1)}s ` +
        `(${(timings[k]! / buildTimings.length / 1000).toFixed(1)}s/build, ${share(k)})`,
      );
    }
    const slowest = [...buildTimings].sort((a, b) => b.total - a.total)[0]!;
    console.log(`[timing]   slowest    ${slowest.version} ${(slowest.total / 1000).toFixed(1)}s`);
    emitTiming(
      `# ${buildTimings.length} builds, avg ${(avg / 1000).toFixed(1)}s | ` +
      ["download", "parse", "flatten", "validate", "render", "publish"]
        .filter((k) => k in timings)
        .map((k) => `${k} ${(timings[k]! / 1000).toFixed(0)}s ${share(k)}`)
        .join(" | "),
    );
  }

  const stats = store.stats();
  console.log(`\n[ingest] done: ${results.filter((r) => r.action === "published").length} published, ` +
    `${results.filter((r) => r.action === "republished").length} republished, ` +
    `${results.filter((r) => r.action === "skipped").length} skipped, ` +
    `${results.filter((r) => r.action === "unavailable").length} unavailable, ` +
    `${results.filter((r) => r.action === "failed").length} failed`);
  console.log(`[ingest] store: ${stats.bundles} bundles, ${(stats.totalBytes / 1e6).toFixed(1)}MB`);
  // probe-resolved sizes were backfilled during the loop; persist them
  registry.save();

  const failed = results.filter((r) => r.action === "failed");
  if (failed.length > 0) {
    console.error("[ingest] failures:");
    for (const f of failed) console.error(`  ${f.version}: ${f.detail}`);
    process.exit(1);
  }
}

void statSync;
main().catch((e) => {
  console.error("[ingest] fatal:", e);
  process.exit(1);
});
