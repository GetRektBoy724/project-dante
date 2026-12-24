import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveEvents, scanNamespaceChanges } from "../scripts/build-corpus-log.js";
import type { CorpusEvent } from "@dante/shared";
import type { IndexBuilds } from "../scripts/build-corpus-log.js";

/**
 * The corpus log derives events from consecutive index revisions. These
 * tests pin the derivation: the baseline collapse (one event per namespace,
 * not per build), the re-derive aggregate (hash churn without flag change),
 * and the quarantine/reinstate transition — the misattributed flag is the
 * only per-build state besides the hash.
 */

const REV = { hash: "a".repeat(40), date: "2026-12-24T00:00:00+07:00" };
const REV2 = { hash: "b".repeat(40), date: "2026-12-25T00:00:00+07:00" };

const build = (buildnumber: string, buildHash = "h1", misattributed?: boolean, pdbTrueArch?: string) =>
  ({ buildnumber, arch: "x64", binary: "ntoskrnl.exe", buildHash, misattributed, pdbTrueArch });

const kinds = (events: CorpusEvent[]) => events.map((e) => e.kind);
const find = (events: CorpusEvent[], kind: CorpusEvent["kind"], buildnumber?: string) =>
  events.find((e) => e.kind === kind && (buildnumber == null || e.buildnumber === buildnumber))!;

describe("deriveEvents", () => {
  it("the first revision collapses to one baseline event per namespace", () => {
    const builds = [build("10.0.28000.1"), build("10.0.28000.2"),
      { ...build("10.0.28000.1"), binary: "win32k.sys" }];
    const { events, next } = deriveEvents(REV, builds, new Map());
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ kind: "baseline_import", binary: "ntoskrnl.exe", count: 2 });
    expect(events[1]).toMatchObject({ kind: "baseline_import", binary: "win32k.sys", count: 1 });
    expect(next.size).toBe(3);
  });

  it("new builds emit one event each, newest version first", () => {
    const previous = new Map([["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1" }]]);
    const builds = [build("10.0.30"), build("10.0.20"), build("10.0.1")];
    const { events } = deriveEvents(REV, builds, previous);
    expect(kinds(events)).toEqual(["build_added", "build_added"]);
    expect(events.map((e) => e.buildnumber)).toEqual(["10.0.30", "10.0.20"]);
  });

  it("hash churn on unchanged provenance aggregates as builds_republished", () => {
    const previous = new Map([
      ["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1" }],
      ["ntoskrnl.exe/x64/10.0.2", { buildHash: "h1" }],
    ]);
    const builds = [build("10.0.1", "h2"), build("10.0.2", "h2")];
    const { events } = deriveEvents(REV, builds, previous);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "builds_republished", count: 2 });
  });

  it("setting the misattributed flag emits build_quarantined with the true arch", () => {
    const previous = new Map([["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1" }]]);
    const builds = [build("10.0.1", "h1", true, "arm64")];
    const { events } = deriveEvents(REV, builds, previous);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "build_quarantined", buildnumber: "10.0.1", pdbTrueArch: "arm64",
    });
    expect(events[0].reason).toContain("PDB");
  });

  it("clearing the flag emits build_reinstated, not another quarantine", () => {
    const previous = new Map([["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1", misattributed: true }]]);
    const builds = [build("10.0.1")];
    const { events } = deriveEvents(REV, builds, previous);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("build_reinstated");
  });

  it("a build vanishing from the index emits build_removed", () => {
    const previous = new Map([
      ["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1" }],
      ["ntoskrnl.exe/x64/10.0.2", { buildHash: "h1" }],
    ]);
    const { events } = deriveEvents(REV, [build("10.0.1")], previous);
    expect(find(events, "build_removed", "10.0.2")).toBeTruthy();
    expect(find(events, "build_added", "10.0.1")).toBeUndefined();
  });

  it("quarantine and addition in one commit order flags first, additions after", () => {
    const previous = new Map([["ntoskrnl.exe/x64/10.0.1", { buildHash: "h1" }]]);
    const builds = [build("10.0.1", "h1", true, "arm64"), build("10.0.9")];
    const { events } = deriveEvents(REV2, builds, previous);
    expect(kinds(events)).toEqual(["build_quarantined", "build_added"]);
  });
});

describe("scanNamespaceChanges", () => {
  const index: IndexBuilds = { builds: [
    { ...build("10.0.30", "h1"), misattributed: true },
    build("10.0.20"), build("10.0.10"),
  ] };

  it("counts states after the first as change points, skipping misattributed builds", () => {
    const root = mkdtempSync(join(tmpdir(), "corpus-log-"));
    try {
      const dir = join(root, "data", "timelines", "ntoskrnl.exe", "x64");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "_EPROCESS.json"), JSON.stringify({
        states: [{ from: "10.0.10" }, { from: "10.0.20" }, { from: "10.0.5" }],
      }));
      const out = scanNamespaceChanges(root, ["ntoskrnl.exe/x64"], index);
      // 10.0.20 changed (1 type); the 10.0.5 state is not an index build;
      // 10.0.30 is misattributed so it is not a change target
      expect(out["ntoskrnl.exe/x64"]).toEqual({
        "10.0.20": { from: "10.0.10", count: 1 },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns nothing for a namespace with no timeline directory", () => {
    expect(scanNamespaceChanges("/nonexistent-root", ["ntoskrnl.exe/x64"], index))
      .toEqual({});
  });
});