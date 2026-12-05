import { describe, expect, it } from "vitest";
import { absenceSpans } from "../src/timeline-gaps.js";

describe("absenceSpans", () => {
  const range = ["a", "b", "c", "d", "e", "f"];

  it("summarizes an interior gap as one span", () => {
    expect(
      absenceSpans(
        [
          { from: "a", to: "b" },
          { from: "e", to: "f" },
        ],
        range,
      ),
    ).toEqual([{ from: "c", to: "d" }]);
  });

  it("reports head and tail absence", () => {
    expect(absenceSpans([{ from: "c", to: "d" }], range)).toEqual([
      { from: "a", to: "b" },
      { from: "e", to: "f" },
    ]);
  });

  it("returns nothing when the type is present throughout", () => {
    expect(absenceSpans([{ from: "a", to: "f" }], range)).toEqual([]);
  });

  it("handles an empty presence (absent in every build)", () => {
    expect(absenceSpans([], range)).toEqual([{ from: "a", to: "f" }]);
  });
});
