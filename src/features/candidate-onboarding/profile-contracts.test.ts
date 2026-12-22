import { describe, expect, it } from "vitest";
import {
  expandedProfileInputSchema,
  preferenceInputSchema,
  professionalLinkInputSchema,
} from "./profile-contracts";

describe("expanded profile contracts", () => {
  it("accepts optional empty profile expansion", () => {
    expect(expandedProfileInputSchema.parse({})).toMatchObject({
      certifications: [],
      achievements: [],
      professionalLinks: [],
    });
  });

  it("rejects invalid salary ranges and required availability details", () => {
    expect(() =>
      preferenceInputSchema.parse({
        salaryMin: 100,
        salaryMax: 10,
        availability: "immediate",
      }),
    ).toThrow();
    expect(() => preferenceInputSchema.parse({ availability: "specific_date" })).toThrow();
  });

  it("requires HTTPS professional links", () => {
    expect(() =>
      professionalLinkInputSchema.parse({ kind: "website", url: "http://example.test" }),
    ).toThrow();
  });

  it("rejects unknown fields at the boundary", () => {
    expect(() => expandedProfileInputSchema.parse({ unexpected: "value" })).toThrow();
  });
});
