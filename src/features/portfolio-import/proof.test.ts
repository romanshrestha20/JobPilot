import { describe, expect, it } from "vitest";
import { createPortfolioProof, verifyPortfolioProof } from "./proof";
import type { PortfolioSuggestion } from "./types";

const suggestion: PortfolioSuggestion = {
  source: "github",
  sourceId: "42",
  sourceUrl: "https://github.com/alex/jobpilot",
  sourceUpdatedAt: new Date("2026-12-01T10:00:00Z"),
  name: "jobpilot",
  description: "A job-search assistant.",
  contribution: "Created and maintained this project",
  skills: ["TypeScript"],
  startMonth: "2025-01",
  endMonth: null,
  homepage: null,
};

describe("portfolio suggestion proof", () => {
  it("rejects edited server suggestions", () => {
    const proof = createPortfolioProof(suggestion, "secret");
    expect(verifyPortfolioProof(suggestion, proof, "secret")).toBe(true);
    expect(verifyPortfolioProof({ ...suggestion, name: "Forged" }, proof, "secret")).toBe(false);
  });
});
