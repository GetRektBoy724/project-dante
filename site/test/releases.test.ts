import { describe, it, expect } from "vitest";
import { releaseGroups, compareBuild, releaseInvariant } from "../src/releases.js";

const b = (buildnumber: string, family: string, osname: string) => ({ buildnumber, family, osname });

describe("release grouping", () => {
  const builds = [
    b("10.0.14393.0", "Windows 10", "1607"),
    b("10.0.14393.3866", "Windows 10", "1607"),
    b("10.0.14393.9685", "Windows 10", "1607"),
    b("10.0.10240.16384", "Windows 10", "1507"),
    b("10.0.22621.1", "Windows 11", "22H2"),
  ];

  it("groups by family and release, ordered by base build", () => {
    const g = releaseGroups(builds);
    expect(g.map((x) => `${x.family}/${x.osname}`)).toEqual([
      "Windows 10/1507", "Windows 10/1607", "Windows 11/22H2",
    ]);
  });

  it("records the first and newest build of the line", () => {
    const g = releaseGroups(builds).find((x) => x.osname === "1607")!;
    expect(g.base).toBe("10.0.14393.0");
    expect(g.newest).toBe("10.0.14393.9685");
    expect(g.builds).toHaveLength(3);
  });

  it("splits the same release name under different families", () => {
    const g = releaseGroups([
      b("10.0.22000.1", "Windows 11", "22H2"),
      b("10.0.19045.1", "Windows 10", "22H2"),
    ]);
    expect(g).toHaveLength(2);
  });

  it("compares numerically, not as text", () => {
    expect(compareBuild("10.0.26100.863", "10.0.26100.8521")).toBeLessThan(0);
    expect(compareBuild("10.0.28000.1", "10.0.26100.9")).toBeGreaterThan(0);
  });
});

describe("release invariant", () => {
  it("accepts a clean grouping", () => {
    const g = releaseGroups([
      b("10.0.14393.0", "Windows 10", "1607"),
      b("10.0.14393.9685", "Windows 10", "1607"),
    ]);
    expect(releaseInvariant(g)).toEqual([]);
  });

  it("flags a build labelled into the wrong release", () => {
    const g = releaseGroups([
      b("10.0.14393.0", "Windows 10", "1607"),
      b("10.0.19041.1", "Windows 10", "1607"),
    ]);
    expect(releaseInvariant(g)).toHaveLength(1);
  });
});
