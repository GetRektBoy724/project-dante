import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SymsrvClient, peUrl, pdbUrl, ArtifactUnavailableError } from "../src/symsrv/symsrv.js";
import { parsePdbDebugEntry } from "../src/probe/pe-debug-dir.js";
import { fetchNtoskrnlEntries, KnownBuildsRegistry, type BuildCandidate } from "../src/discovery/winbindex.js";
import { checkInvariants, reportIsClean } from "../src/invariants/invariants.js";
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
const CACHE = join(import.meta.dirname, "..", "..", "data", "pdb-cache");
const STORE = join(import.meta.dirname, "..", "..", "data", "store");
const REGISTRY = join(import.meta.dirname, "..", "..", "data", "known-builds.json");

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

  const cli = existsSync(CLI) ? CLI : DEBUG_CLI;
  mkdirSync(CACHE, { recursive: true });

  // 1. Discovery: winbindex + append-only registry
  let builds: BuildCandidate[];
  try {
    builds = await fetchNtoskrnlEntries("x64");
    console.log(`[ingest] discovery: ${builds.length} ntoskrnl builds from winbindex`);
  } catch (e) {
    console.warn(`[ingest] winbindex unreachable (${(e as Error).message}); falling back to registry`);
    builds = [] as BuildCandidate[];
  }
  const registry = new KnownBuildsRegistry(REGISTRY);
  const { added } = registry.addAll(builds, "winbindex");
  registry.save();
  console.log(`[ingest] registry: ${registry.builds().length} known (+${added})`);

  // merge: registry entries not in current discovery (e.g. winbindex dark);
  // normalized to the discovery-candidate shape the pipeline consumes
  const byVersion = new Map<string, BuildCandidate>(
    registry.builds().map((b) => [
      b.version,
      {
        sha256: b.sha256, version: b.version,
        peTimestamp: b.peTimestamp, virtualSize: b.virtualSize, size: 0,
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
  const client = new SymsrvClient();

  // --rerender: re-derive existing builds only (no new downloads); used to
  // republish cSource after a renderer change
  if (args.includes("--rerender")) {
    const known = new Set(store.list()?.builds.map((b) => b.buildnumber) ?? []);
    ordered = ordered.filter((b) => known.has(b.version.split(" ")[0]!));
  }
  const results: IngestResult[] = [];
  let published = 0;

  for (const build of ordered) {
    if (published >= limit) break;

    const version = build.version.split(" ")[0]!;
    // dedupe: already in the store with this exact version?
    const existingHash = store.hashOf(BINARY, "x64", version);
    const storedRv = store.rendererVersionOf(BINARY, "x64", version);
    if (existingHash && storedRv === RENDERER_VERSION) {
      results.push({ version, action: "skipped", detail: "already published" });
      continue;
    }

    try {
      // download (cached by content)
      const pdbPath = join(CACHE, `${build.sha256.slice(0, 12)}.pdb`);
      if (!existsSync(pdbPath)) {
        console.log(`[ingest] ${version}: downloading PE+PDB from msdl...`);
        const pe = await client.get(peUrl("ntoskrnl.exe", build.peTimestamp, build.virtualSize));
        if (pe.byteLength === 0) {
          throw new ArtifactUnavailableError(
            peUrl("ntoskrnl.exe", build.peTimestamp, build.virtualSize), 200,
          );
        }
        const entry = parsePdbDebugEntry(pe);
        const pdb = await client.get(pdbUrl(entry.pdbName, entry.guid, entry.age));
        writeFileSync(pdbPath, pdb);
      }

      // parse
      const res = spawnSync(cli, [pdbPath], { maxBuffer: 256 * 1024 * 1024 });
      if (res.status !== 0) {
        results.push({ version, action: "failed", detail: "CLI failed: " + res.stderr.toString().slice(0, 200) });
        continue;
      }
      const envelope: PdbEnvelope = JSON.parse(res.stdout.toString());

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
      const report = checkInvariants(envelope);
      if (!reportIsClean(report)) {
        results.push({
          version, action: "failed",
          detail: `invariants failed: ${JSON.stringify(report.violations).slice(0, 200)}`,
        });
        continue;
      }

      // standing alarm 4: rendered C must be clean — an unresolved type,
      // an unsubstituted field placeholder, or an unparsed bitfield means
      // the renderer lost a real-PDB shape (the bug class G6 guards)
      const doc = buildDumpDocument(envelope, {
        binary: BINARY,
        family: "", osname: "",
        buildnumber: version, arch: "x64",
        timestamp: build.peTimestamp,
      });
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

      // dump + publish (append-only)
      const { action } = store.publish(doc);
      results.push({
        version, action,
        detail: action === "skipped"
          ? "hash match — idempotent skip"
          : `${doc.types.length} types, ${doc.symbols.length} symbols, hash ${doc.buildHash.slice(0, 12)}`,
      });
      if (action !== "skipped") published++;
      console.log(`[ingest] ${version}: ${action} — ${results[results.length - 1]!.detail}`);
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

  const stats = store.stats();
  console.log(`\n[ingest] done: ${results.filter((r) => r.action === "published").length} published, ` +
    `${results.filter((r) => r.action === "republished").length} republished, ` +
    `${results.filter((r) => r.action === "skipped").length} skipped, ` +
    `${results.filter((r) => r.action === "unavailable").length} unavailable, ` +
    `${results.filter((r) => r.action === "failed").length} failed`);
  console.log(`[ingest] store: ${stats.bundles} bundles, ${(stats.totalBytes / 1e6).toFixed(1)}MB`);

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
