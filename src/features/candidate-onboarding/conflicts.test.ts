import { describe, expect, it } from "vitest";
import { findBatchDuplicates, normalizedIdentityKey } from "./conflicts";

describe("onboarding duplicate contracts", () => {
  it("normalizes identity keys deterministically", () => {
    expect(normalizedIdentityKey([" Skill ", "TypeScript "])).toBe("skill|typescript");
  });

  it("reports only repeated items in the same batch", () => {
    expect(
      findBatchDuplicates(["skill|typescript", "experience|northstar", "skill|typescript"]),
    ).toEqual([{ identityKey: "skill|typescript", source: "same_batch", index: 2 }]);
  });
});
