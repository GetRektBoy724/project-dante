import { describe, expect, it } from "vitest";
import { groupRunsByPresence, rvaHex } from "../src/symbol-runs.js";

const run = (from: string, to: string, rva: number) => ({ from, to, rva, section: 5 });

describe("groupRunsByPresence", () => {
  const runs = [
    run("10.0.14393.0", "10.0.14393.1000", 0x100),
    run("10.0.14393.2000", "10.0.14393.3000", 0x200),
    run("10.0.15063.0", "10.0.15063.500", 0x300),
  ];
  const presence = [
    { from: "10.0.14393.0", to: "10.0.14393.3000" },
    { from: "10.0.15063.0", to: "10.0.15063.500" },
  ];

  it("groups runs under their presence interval", () => {
    const groups = groupRunsByPresence(runs, presence);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.runs.map((r) => r.rva)).toEqual([0x100, 0x200]);
    expect(groups[1]!.runs.map((r) => r.rva)).toEqual([0x300]);
  });

  it("preserves the presence intervals' input order", () => {
    const groups = groupRunsByPresence(runs, [...presence].reverse());
    expect(groups.map((g) => g.interval.from)).toEqual([
      "10.0.15063.0",
      "10.0.14393.0",
    ]);
  });

  it("drops intervals that own no runs", () => {
    const groups = groupRunsByPresence(runs, [
      ...presence,
      { from: "10.0.10240.16384", to: "10.0.10240.16384" },
    ]);
    expect(groups).toHaveLength(2);
  });

  it("compares versions numerically when assigning runs", () => {
    // "…9685" < "…16384" lexically but > numerically — only the numeric
    // order admits the run into the interval, and the corpus sorts numerically
    const groups = groupRunsByPresence(
      [run("10.0.10240.9685", "10.0.10240.9685", 0x40)],
      [{ from: "10.0.10240.0", to: "10.0.10240.16384" }],
    );
    expect(groups[0]!.runs).toHaveLength(1);
  });
});

describe("rvaHex", () => {
  it("formats without padding, and keeps RVA 0 as a real value", () => {
    expect(rvaHex(3273440)).toBe("0x31f2e0");
    expect(rvaHex(0)).toBe("0x0");
  });
});
