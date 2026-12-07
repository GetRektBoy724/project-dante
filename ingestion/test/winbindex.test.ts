import { describe, it, expect, vi } from "vitest";
import { fetchNtoskrnlEntries, KnownBuildsRegistry, compareVersions } from "../src/discovery/winbindex.js";
import { readFileSync, rmSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sampleEntry = (sha: string, version: string, machineType = 34404) => ({
  [sha]: {
    fileInfo: {
      size: 1000,
      md5: "m",
      sha1: "s",
      sha256: sha,
      machineType,
      timestamp: 1719000000,
      virtualSize: 8744960,
      version,
      description: "NT Kernel & System",
    },
    windowsVersions: {},
  },
});

function fakeWinbindexFetch(entries: unknown) {
  const gz = gzipSync(Buffer.from(JSON.stringify(entries)));
  return vi.fn(async () =>
    new Response(gz as unknown as BodyInit, { status: 200 }),
  ) as unknown as typeof fetch;
}

describe("winbindex discovery", () => {
  it("parses the verified gh-pages shape and filters by arch", async () => {
    const fetchFn = fakeWinbindexFetch({
      ...sampleEntry("a".repeat(40), "10.0.26100.1742"),
      ...sampleEntry("b".repeat(40), "10.0.10240.17914", 332),
    });
    const builds = await fetchNtoskrnlEntries("x64", fetchFn);
    expect(builds).toHaveLength(1);
    expect(builds[0]).toMatchObject({
      sha256: "a".repeat(40),
      version: "10.0.26100.1742",
      peTimestamp: 1719000000,
      virtualSize: 8744960,
    });
  });

  it("orders newest build first", async () => {
    const fetchFn = fakeWinbindexFetch({
      ...sampleEntry("a".repeat(40), "10.0.26100.1000"),
      ...sampleEntry("b".repeat(40), "10.0.26100.2454"),
    });
    const builds = await fetchNtoskrnlEntries("x64", fetchFn);
    expect(builds[0].version).toBe("10.0.26100.2454");
  });

  it("skips malformed entries rather than failing the run", async () => {
    const fetchFn = fakeWinbindexFetch({
      ...sampleEntry("a".repeat(40), "10.0.26100.1742"),
      broken: { nope: true },
    });
    const builds = await fetchNtoskrnlEntries("x64", fetchFn);
    expect(builds).toHaveLength(1);
  });

  it("surfaces fetch failure as an error", async () => {
    const fetchFn = (async () => new Response("x", { status: 503 })) as unknown as typeof fetch;
    await expect(fetchNtoskrnlEntries("x64", fetchFn)).rejects.toThrow("503");
  });
});

describe("known-builds registry (append-only)", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "dante-reg-"));

  it("appends unknown builds and skips known ones", () => {
    const d = dir();
    const reg = new KnownBuildsRegistry(join(d, "registry.json"), () => "2026-12-01T00:00:00Z");
    const { added } = reg.addAll(
      [
        { sha256: "a".repeat(40), version: "10.0.1.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 },
        { sha256: "b".repeat(40), version: "10.0.2.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 },
      ],
      "winbindex",
    );
    expect(added).toBe(2);
    reg.save();

    const reg2 = new KnownBuildsRegistry(join(d, "registry.json"));
    const { added: added2 } = reg2.addAll(
      [
        { sha256: "a".repeat(40), version: "10.0.1.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 },
        { sha256: "c".repeat(40), version: "10.0.3.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 },
      ],
      "winbindex",
    );
    expect(added2).toBe(1);
    expect(reg2.builds()).toHaveLength(3);
    rmSync(d, { recursive: true, force: true });
  });

  it("preserves entries when a later discovery run finds nothing new", () => {
    const d = dir();
    const reg = new KnownBuildsRegistry(join(d, "registry.json"));
    reg.addAll(
      [{ sha256: "a".repeat(40), version: "10.0.1.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 }],
      "winbindex",
    );
    reg.save();
    const reg2 = new KnownBuildsRegistry(join(d, "registry.json"));
    reg2.addAll([], "winbindex");
    reg2.save();
    const persisted = JSON.parse(readFileSync(join(d, "registry.json"), "utf-8"));
    expect(persisted.builds).toHaveLength(1);
    rmSync(d, { recursive: true, force: true });
  });

  it("records provenance per entry", () => {
    const d = dir();
    const reg = new KnownBuildsRegistry(join(d, "registry.json"), () => "2026-12-01T00:00:00Z");
    reg.addAll(
      [{ sha256: "a".repeat(40), version: "10.0.1.0", peTimestamp: 1, virtualSize: 2, virtualSizeCandidates: null, size: 3 }],
      "uupdump",
    );
    expect(reg.builds()[0]).toMatchObject({ discoveredBy: "uupdump", discoveredAt: "2026-12-01T00:00:00Z" });
    rmSync(d, { recursive: true, force: true });
  });
});

describe("version comparison", () => {
  it("orders numeric segments correctly", () => {
    expect(compareVersions("10.0.26100.2454", "10.0.26100.1742")).toBeGreaterThan(0);
    expect(compareVersions("10.0.10240.17914 (th1.180627-1911)", "10.0.10240.1600")).toBeGreaterThan(0);
  });
});
