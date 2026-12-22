import { describe, expect, it } from "vitest";
import { evidenceSupportsText, normalizeEvidenceText, validateEvidence } from "./evidence";
import { SYNTHETIC_EVIDENCE_SOURCES, SYNTHETIC_MESSAGE_ID } from "./fixtures.testkit";

describe("onboarding evidence", () => {
  it("normalizes whitespace and punctuation conservatively", () => {
    expect(normalizeEvidenceText(" TypeScript services! ")).toBe("typescript services");
    expect(evidenceSupportsText("Built TypeScript services.", "TypeScript services")).toBe(true);
  });

  it("rejects evidence that is not present in the cited message", () => {
    expect(
      validateEvidence(
        { messageId: SYNTHETIC_MESSAGE_ID, quote: "managed a team" },
        SYNTHETIC_EVIDENCE_SOURCES,
      ),
    ).toBe(false);
  });
});
