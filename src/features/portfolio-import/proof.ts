import { createHmac, timingSafeEqual } from "node:crypto";
import type { PortfolioSuggestion } from "./types";

const canonical = (suggestion: PortfolioSuggestion) =>
  JSON.stringify({
    source: suggestion.source,
    sourceId: suggestion.sourceId,
    sourceUrl: suggestion.sourceUrl,
    sourceUpdatedAt: suggestion.sourceUpdatedAt.toISOString(),
    name: suggestion.name,
    description: suggestion.description,
    contribution: suggestion.contribution,
    skills: suggestion.skills,
    startMonth: suggestion.startMonth,
    endMonth: suggestion.endMonth,
    homepage: suggestion.homepage,
  });

export function createPortfolioProof(suggestion: PortfolioSuggestion, secret: string): string {
  return createHmac("sha256", secret).update(canonical(suggestion)).digest("base64url");
}

export function verifyPortfolioProof(
  suggestion: PortfolioSuggestion,
  proof: string,
  secret: string,
): boolean {
  const expected = Buffer.from(createPortfolioProof(suggestion, secret));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
