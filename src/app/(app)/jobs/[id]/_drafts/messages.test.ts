import { describe, expect, it } from "vitest";
import { FAILURE_CODES } from "@/features/job-drafts/domain/draft-state";
import { FAILURE_MESSAGES, usesOwnParagraph, usesOwnSummary } from "./messages";

describe("draft messages", () => {
  it("has a plain message for every failure code, including unsupported_content", () => {
    for (const code of FAILURE_CODES) expect(FAILURE_MESSAGES[code], code).toMatch(/\w/);
    expect(FAILURE_MESSAGES.unsupported_content).toMatch(/Add evidence/);
    expect(FAILURE_MESSAGES.invalid_output).not.toMatch(/evidence/);
  });

  it("recognises a CV whose summary is the candidate's own", () => {
    expect(usesOwnSummary("draft-cv-tailoring.v4+own-summary")).toBe(true);
    expect(usesOwnSummary("draft-cv-tailoring.v4+correction+own-summary")).toBe(true);
    expect(usesOwnSummary("draft-cv-tailoring.v4+correction")).toBe(false);
    expect(usesOwnSummary(null)).toBe(false);
  });

  it("recognises a letter with a paragraph of the candidate's own facts", () => {
    expect(usesOwnParagraph("draft-cover-letter.v5+own-paragraph")).toBe(true);
    expect(usesOwnParagraph("draft-cover-letter.v5+correction+own-paragraph")).toBe(true);
    expect(usesOwnParagraph("draft-cover-letter.v5+correction")).toBe(false);
    expect(usesOwnParagraph(null)).toBe(false);
  });
});
