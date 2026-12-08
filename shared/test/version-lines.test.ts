import { describe, it, expect } from "vitest";
import { VERSION_LINES, fileBaseOf, lineOf, osBuildOf, windowsVersionsOf } from "../src/version-lines.js";

/**
 * The enablement structure: a marketing version can ship without new files,
 * so a file version maps to a SET of Windows versions and never the reverse.
 * Anchored to a live 26H2 device: OS 26300.9974, kernel file 10.0.26100.9974.
 */

describe("lineOf", () => {
  it("resolves a build to the largest line at-or-below it", () => {
    expect(lineOf(26100)!.fileBuild).toBe(26100);
    expect(lineOf(26199)!.fileBuild).toBe(26100); // within the 26100 range
    expect(lineOf(10240)!.fileBuild).toBe(10240);
  });

  it("resolves unknown future builds to the newest line", () => {
    expect(lineOf(99999)!.fileBuild).toBe(28000);
  });

  it("resolves nothing below the oldest line", () => {
    expect(lineOf(9200)).toBeNull();
  });
});

describe("windowsVersionsOf", () => {
  it("a 26100.x file serves 24H2, 25H2, and 26H2 — newest first", () => {
    expect(windowsVersionsOf(26100)).toEqual(["26H2", "25H2", "24H2"]);
  });

  it("a 19041.x file serves 2004 through 22H2", () => {
    expect(windowsVersionsOf(19041)).toEqual(["22H2", "21H2", "21H1", "20H2", "2004"]);
  });

  it("a 28000.x file serves only 26H1 (no enablement yet)", () => {
    expect(windowsVersionsOf(28000)).toEqual(["26H1"]);
  });
});

describe("osBuildOf", () => {
  it("the OS build a 26100 kernel reports on a 25H2 device", () => {
    expect(osBuildOf(26100, "25H2")).toBe(26200);
    expect(osBuildOf(26100, "26H2")).toBe(26300);
    expect(osBuildOf(26100, "24H2")).toBe(26100);
  });

  it("null for a name this line never served", () => {
    expect(osBuildOf(26100, "22H2")).toBeNull();
  });
});

describe("fileBaseOf", () => {
  it("strips an enablement line down to its base", () => {
    expect(fileBaseOf(26300)).toBe(26100);
    expect(fileBaseOf(26200)).toBe(26100);
    expect(fileBaseOf(26300)).toBe(26100); // the live 26H2 case
    expect(fileBaseOf(22631)).toBe(22621);
    expect(fileBaseOf(19045)).toBe(19041);
  });

  it("a base line maps to itself", () => {
    expect(fileBaseOf(26100)).toBe(26100);
    expect(fileBaseOf(28000)).toBe(28000);
  });

  it("null for builds older than every line", () => {
    expect(fileBaseOf(9200)).toBeNull();
  });
});

describe("VERSION_LINES", () => {
  it("names and osBuilds are parallel arrays", () => {
    for (const line of VERSION_LINES) {
      expect(line.names).toHaveLength(line.osBuilds.length);
    }
  });
});
