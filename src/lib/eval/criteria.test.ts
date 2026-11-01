import { describe, expect, it } from "vitest";
import { atLeast, atMost, equalsZero } from "./criteria";

describe("criteria helpers", () => {
  it("never turn a missing value into a pass", () => {
    expect(atLeast(null, 0.5)).toBe("not_evaluable");
    expect(atMost(null, 0.5)).toBe("not_evaluable");
    expect(equalsZero(null)).toBe("not_evaluable");
  });
  it("compare inclusively", () => {
    expect(atLeast(0.8, 0.8)).toBe("met");
    expect(atLeast(0.79, 0.8)).toBe("missed");
    expect(atMost(0.2, 0.2)).toBe("met");
    expect(atMost(0.21, 0.2)).toBe("missed");
    expect(equalsZero(0)).toBe("met");
    expect(equalsZero(1)).toBe("missed");
  });
});
