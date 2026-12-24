import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { compareVersionsDesc } from "@dante/shared";
import type { CorpusEvent, CorpusLog, PairChanges } from "@dante/shared";

/**
 * Builds data/store/corpus-log.json from the git history of
 * data/store/index.json. The index is committed after every ingest run and
 * records no dates of its own, so git IS the corpus's change history: the
 * committer date of the revision that first listed a build is when we first
 * saw it, the revision that set `misattributed` is the quarantine, and
 * buildHash churn on unchanged provenance is a renderer re-derive.
 *
 * The log is DERIVED data — this script regenerates it, so no ingest step
 * has to remember to append. Incremental by default: revisions up to the
 * log's `cursor` are skipped and their events kept verbatim. A cursor that
 * no longer exists in history (history rewrite) forces a full rebuild.
 * `--full` rebuilds from scratch.
 *
 * The `changes` map (per-namespace layout-change counts, powering the
 * changelog's "N types changed vs previous" links) is recomputed from
 * data/timelines for every namespace this run touched — timeline files
 * carry change points only, so a type whose state starts at build B is one
 * type that changed AT B.
 *
 * Usage: tsx scripts/build-corpus-log.ts [--full]
 */

export interface BuildCorpusLogOptions {
  full?: boolean;
}

/** One index.json revision as git reports it. */
interface Revision {
  hash: string;
  /** committer date, ISO 8601 */
  date: string;
}

interface BuildState {
  buildHash: string;
  misattributed?: boolean;
  pdbTrueArch?: string;
}

export interface IndexBuilds {
  builds: Array<{
    buildnumber: string;
    arch: string;
    binary: string;
    buildHash: string;
    misattributed?: boolean;
    pdbTrueArch?: string;
  }>;
}

const QUARANTINE_REASON = "shared PDB GUID across arches";

/** The namespace key used by events and the changes map. */
const nsOf = (binary: string, arch: string): string => `${binary}/${arch}`;

function git(root: string, args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf-8",
    maxBuffer: 512 * 1024 * 1024,
  });
}

/** Every revision that touched the store index, oldest first. */
function listRevisions(root: string): Revision[] {
  const out = git(root, [
    "log", "--reverse", "--format=%H %cI", "--", "data/store/index.json",
  ]);
  return out.split("\n").filter((l) => l.trim() !== "").map((line) => {
    const sp = line.indexOf(" ");
    return { hash: line.slice(0, sp), date: line.slice(sp + 1) };
  });
}

function readIndexAt(root: string, hash: string): IndexBuilds {
  const raw = git(root, ["show", `${hash}:data/store/index.json`]);
  return JSON.parse(raw) as IndexBuilds;
}

/**
 * Diffs one revision against the previous state and emits its events.
 * Pure so the git plumbing stays out of the tests.
 */
export function deriveEvents(
  rev: Revision,
  builds: IndexBuilds["builds"],
  previous: Map<string, BuildState>,
): { events: CorpusEvent[]; next: Map<string, BuildState> } {
  const next = new Map<string, BuildState>();
  for (const b of builds) {
    next.set(`${b.binary}/${b.arch}/${b.buildnumber}`, {
      buildHash: b.buildHash,
      misattributed: b.misattributed,
      pdbTrueArch: b.pdbTrueArch,
    });
  }

  const events: CorpusEvent[] = [];
  const event = (e: Omit<CorpusEvent, "at" | "commit">): CorpusEvent => ({
    at: rev.date, commit: rev.hash.slice(0, 12), ...e,
  });

  if (previous.size === 0) {
    // first revision: the whole corpus arrives at once — one event per
    // namespace, not one per build
    const perNs = new Map<string, number>();
    for (const b of builds) {
      const k = nsOf(b.binary, b.arch);
      perNs.set(k, (perNs.get(k) ?? 0) + 1);
    }
    for (const [ns, count] of [...perNs.entries()].sort()) {
      const [binary, arch] = ns.split("/");
      events.push(event({ kind: "baseline_import", binary: binary!, arch: arch!, count }));
    }
    return { events, next };
  }

  // additions and removals, per build
  const removed: CorpusEvent[] = [];
  const added: CorpusEvent[] = [];
  const flagEvents: CorpusEvent[] = [];
  const republished = new Map<string, number>();

  for (const [key, state] of next) {
    const before = previous.get(key);
    if (!before) {
      const [binary, arch, buildnumber] = splitKey(key);
      added.push(event({ kind: "build_added", binary, arch, buildnumber }));
      continue;
    }
    if (before.buildHash !== state.buildHash) {
      const [binary, arch] = splitKey(key);
      republished.set(nsOf(binary, arch), (republished.get(nsOf(binary, arch)) ?? 0) + 1);
    }
    const wasFlagged = before.misattributed === true;
    const isFlagged = state.misattributed === true;
    if (wasFlagged !== isFlagged) {
      const [binary, arch, buildnumber] = splitKey(key);
      flagEvents.push(isFlagged
        ? event({
            kind: "build_quarantined", binary, arch, buildnumber,
            reason: QUARANTINE_REASON, ...(state.pdbTrueArch ? { pdbTrueArch: state.pdbTrueArch } : {}),
          })
        : event({ kind: "build_reinstated", binary, arch, buildnumber }));
    }
  }
  for (const key of previous.keys()) {
    if (!next.has(key)) {
      const [binary, arch, buildnumber] = splitKey(key);
      removed.push(event({ kind: "build_removed", binary, arch, buildnumber }));
    }
  }

  // deterministic order within a commit: quarantine/reinstate first (the
  // events people scan for), then removals, additions (newest first), and
  // the re-derive aggregates
  events.push(...flagEvents, ...removed, ...sortByVersion(added));
  for (const [ns, count] of [...republished.entries()].sort()) {
    const [binary, arch] = ns.split("/");
    events.push(event({ kind: "builds_republished", binary, arch, count }));
  }
  return { events, next };
}

function splitKey(key: string): [string, string, string] {
  const c1 = key.indexOf("/");
  const c2 = key.indexOf("/", c1 + 1);
  return [key.slice(0, c1), key.slice(c1 + 1, c2), key.slice(c2 + 1)];
}

function sortByVersion(events: CorpusEvent[]): CorpusEvent[] {
  return events.sort((a, b) => compareVersionsDesc(a.buildnumber ?? "", b.buildnumber ?? ""));
}

/**
 * Recomputes the changes map for the given namespaces from the timeline
 * files: a type whose timeline holds a state starting at build B (other
 * than its first state) changed at B. The diff-link predecessor comes from
 * the index's version order (misattributed builds excluded — they are
 * excluded from timelines too).
 */
export function scanNamespaceChanges(
  root: string,
  namespaces: string[],
  index: IndexBuilds,
): Record<string, Record<string, PairChanges>> {
  const out: Record<string, Record<string, PairChanges>> = {};
  for (const ns of namespaces) {
    const [binary, arch] = ns.split("/");
    const dir = join(root, "data", "timelines", binary!, arch!);
    if (!existsSync(dir)) continue;

    // version order, oldest first; predecessor of b is the build before it
    const versions = index.builds
      .filter((b) => b.binary === binary && b.arch === arch && !b.misattributed)
      .map((b) => b.buildnumber)
      .sort(compareVersionsDesc)
      .reverse();
    const pred = new Map<string, string | null>();
    versions.forEach((v, i) => pred.set(v, i === 0 ? null : versions[i - 1]!));

    const counts = new Map<string, number>();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.name.endsWith(".json")) continue;
      const states = (JSON.parse(readFileSync(join(dir, entry.name), "utf-8")) as {
        states?: Array<{ from?: string }>;
      }).states;
      if (!states) continue;
      // states[0] is the type's introduction, not a change
      for (let i = 1; i < states.length; i++) {
        const from = states[i]!.from;
        if (from != null && pred.has(from)) {
          counts.set(from, (counts.get(from) ?? 0) + 1);
        }
      }
    }

    const map: Record<string, PairChanges> = {};
    for (const [build, count] of counts) {
      const from = pred.get(build);
      if (from != null) map[build] = { from, count };
    }
    out[ns] = map;
  }
  return out;
}

function isShallow(root: string): boolean {
  return git(root, ["rev-parse", "--is-shallow-repository"]).trim() === "true";
}

/** Builds (or incrementally extends) the corpus log at `root`. */
export function buildCorpusLog(root: string, opts: BuildCorpusLogOptions = {}): CorpusLog {
  if (isShallow(root)) {
    // a shallow checkout truncates history, and the log would silently
    // degrade to a baseline of the one visible commit (the CI incident)
    throw new Error(
      "shallow clone detected — the corpus log replays the full history of " +
        "data/store/index.json; run with fetch-depth: 0",
    );
  }
  const store = join(root, "data", "store");
  const logPath = join(store, "corpus-log.json");
  const revisions = listRevisions(root);
  if (revisions.length === 0) {
    throw new Error("no commits touch data/store/index.json — is this the corpus repo?");
  }

  const existing = !opts.full && existsSync(logPath)
    ? (JSON.parse(readFileSync(logPath, "utf-8")) as CorpusLog)
    : null;
  const cursorAt = existing ? revisions.findIndex((r) => r.hash.startsWith(existing.cursor)) : -1;
  // a cursor that no longer exists in history means history was rewritten —
  // the kept events would lie, so rebuild from scratch instead
  const incremental = existing !== null && cursorAt >= 0;

  let events: CorpusEvent[] = incremental ? existing!.events : [];
  let state = new Map<string, BuildState>();
  const touched = new Set<string>();

  if (incremental) {
    const seed = readIndexAt(root, revisions[cursorAt]!.hash);
    for (const b of seed.builds) {
      state.set(`${b.binary}/${b.arch}/${b.buildnumber}`, {
        buildHash: b.buildHash, misattributed: b.misattributed, pdbTrueArch: b.pdbTrueArch,
      });
    }
  }

  for (const rev of revisions.slice(incremental ? cursorAt + 1 : 0)) {
    const builds = readIndexAt(root, rev.hash).builds;
    const { events: derived, next } = deriveEvents(rev, builds, state);
    events.push(...derived);
    for (const e of derived) touched.add(nsOf(e.binary, e.arch));
    state = next;
  }

  const log: CorpusLog = {
    format: 1,
    cursor: revisions[revisions.length - 1]!.hash.slice(0, 12),
    events,
    // untouched namespaces keep their existing counts; on a full rebuild
    // every namespace is rescanned
    changes: {
      ...(incremental ? existing!.changes : {}),
      ...scanNamespaceChanges(root, incremental ? [...touched] : [...new Set(
        builds2namespaces(readIndexAt(root, revisions[revisions.length - 1]!.hash)),
      )], readIndexAt(root, revisions[revisions.length - 1]!.hash)),
    },
  };

  writeFileSync(logPath, JSON.stringify(log, null, 2) + "\n");
  console.log(`[corpus-log] ${events.length} events, cursor ${log.cursor}`);
  return log;
}

function builds2namespaces(index: IndexBuilds): string[] {
  return [...new Set(index.builds.map((b) => nsOf(b.binary, b.arch)))];
}

// ---------- entry ----------

const invokedDirectly =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  try {
    buildCorpusLog(join(import.meta.dirname, "..", ".."), {
      full: process.argv.includes("--full"),
    });
  } catch (e) {
    console.error("[corpus-log] fatal:", e);
    process.exit(1);
  }
}
