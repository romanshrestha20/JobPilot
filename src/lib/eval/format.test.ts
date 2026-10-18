import { describe, expect, it } from "vitest";
import { formatCriteria, formatDeltas } from "./format";

describe("formatCriteria", () => {
  it("prints status, id, value and target, with n/a for a missing value", () => {
    const lines = formatCriteria([
      { id: "a", description: "d1", target: ">= 0.8", value: 0.91234, status: "met" },
      { id: "b", description: "d2", target: "= 0", value: 2, status: "missed" },
      { id: "c", description: "d3", target: ">= 1", value: null, status: "not_evaluable" },
      { id: "d", description: "d4", target: "x", value: null, status: "manual" },
    ]);
    expect(lines).toEqual([
      "MET    a: 0.9123 (target >= 0.8) - d1",
      "MISSED b: 2 (target = 0) - d2",
      "N/A    c: n/a (target >= 1) - d3",
      "MANUAL d: n/a (target x) - d4",
    ]);
  });
});

describe("formatDeltas", () => {
  it("shows signed differences and says so when there are none", () => {
    expect(formatDeltas([])).toEqual(["No numeric differences."]);
    expect(
      formatDeltas([
        { path: "x.rate", a: 0.5, b: 0.75, delta: 0.25 },
        { path: "y", a: 1, b: null, delta: null },
        { path: "z", a: 3, b: 1, delta: -2 },
      ]),
    ).toEqual(["x.rate: 0.5 -> 0.75 (+0.25)", "y: 1 -> n/a", "z: 3 -> 1 (-2)"]);
  });
});
