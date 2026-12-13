import { describe, expect, it } from "vitest";
import { createRemotiveProvider } from "./remotive";
import { discoveredJobSchema } from "./types";

describe("Remotive provider", () => {
  it("normalizes remote jobs and applies location filters", async () => {
    const provider = createRemotiveProvider({
      getJson: async () => ({
        jobs: [
          {
            id: 42,
            title: "Senior Engineer",
            company_name: "Example",
            description: "<p>Build reliable systems.</p>",
            candidate_required_location: "Europe",
            tags: ["TypeScript", "TypeScript"],
            url: "https://remotive.com/remote-jobs/software-dev/senior-engineer-42",
            publication_date: "2026-12-01T10:00:00Z",
          },
          {
            id: 43,
            title: "US Engineer",
            company_name: "Example",
            description: "<p>Not a Finland match.</p>",
            candidate_required_location: "United States",
            tags: [],
            url: "https://remotive.com/remote-jobs/software-dev/us-engineer-43",
            publication_date: null,
          },
        ],
      }),
    });

    const result = await provider.search({ location: "Europe" });
    expect(result.jobs).toMatchObject([
      {
        provider: "remotive",
        providerId: "42",
        remote: true,
        location: "Europe",
        tags: ["TypeScript"],
      },
    ]);
  });

  it("rejects a result whose source URL belongs to another provider", () => {
    expect(() =>
      discoveredJobSchema.parse({
        provider: "remotive",
        providerId: "42",
        title: "Engineer",
        company: "Example",
        location: "Worldwide",
        description: "Description",
        sourceUrl: "https://www.arbeitnow.com/jobs/42",
        remote: true,
        tags: [],
        publishedAt: null,
      }),
    ).toThrow(/does not match its provider/);
  });

  it("rejects provider URLs with credentials", () => {
    expect(() =>
      discoveredJobSchema.parse({
        provider: "remotive",
        providerId: "42",
        title: "Engineer",
        company: "Example",
        location: "Worldwide",
        description: "Description",
        sourceUrl: "https://user:secret@remotive.com/remote-jobs/42",
        remote: true,
        tags: [],
        publishedAt: null,
      }),
    ).toThrow(/does not match its provider/);
  });
});
