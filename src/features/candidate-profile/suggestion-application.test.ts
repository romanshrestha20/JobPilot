import { describe, expect, it } from "vitest";
import { sharedProfileSuggestionSchema } from "./suggestion-application";

const suggestion = {
  source: "cv" as const,
  idempotencyKey: "cv:document-1:skill:typescript",
  baseRevision: BigInt(0),
  operation: "add" as const,
  provenance: { sourceId: "document-1", evidence: "Synthetic CV evidence" },
  target: "skill" as const,
  value: { name: "TypeScript", level: "advanced" as const, yearsOfExperience: 3 },
};

describe("shared profile suggestion contract", () => {
  it("accepts source provenance and a typed target value", () => {
    expect(sharedProfileSuggestionSchema.parse(suggestion)).toEqual(suggestion);
  });

  it("rejects unknown fields and malformed provenance", () => {
    expect(() =>
      sharedProfileSuggestionSchema.parse({
        ...suggestion,
        unexpected: true,
        provenance: { sourceId: "document-1", evidence: "" },
      }),
    ).toThrow();
  });

  it("keeps source identity separate from the profile value", () => {
    const parsed = sharedProfileSuggestionSchema.parse({
      ...suggestion,
      source: "github",
      provenance: {
        sourceId: "repo-1",
        sourceUrl: "https://github.com/example/repo",
        evidence: "Synthetic repository metadata",
      },
    });
    expect(parsed.source).toBe("github");
    expect(parsed.provenance.sourceId).toBe("repo-1");
    expect(parsed).toMatchObject({ value: { name: "TypeScript" } });
  });
});
