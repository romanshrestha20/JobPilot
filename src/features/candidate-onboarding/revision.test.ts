import { describe, expect, it } from "vitest";
import { checkProfileRevision, nextProfileRevision } from "./revision";

describe("profile revision contract", () => {
  it("increments monotonically", () => {
    expect(nextProfileRevision(BigInt(0))).toBe(BigInt(1));
    expect(nextProfileRevision(BigInt(41))).toBe(BigInt(42));
  });

  it("detects stale suggestions without overwriting current data", () => {
    expect(checkProfileRevision(BigInt(3), BigInt(3))).toEqual({ ok: true, current: BigInt(3) });
    expect(checkProfileRevision(BigInt(4), BigInt(3))).toEqual({
      ok: false,
      reason: "stale",
      current: BigInt(4),
      expected: BigInt(3),
    });
  });
});
