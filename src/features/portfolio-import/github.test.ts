import { describe, expect, it } from "vitest";
import { fetchGithubPortfolio } from "./github";
import { excludeExistingProjects, githubProfileInput } from "./types";

const repo = {
  id: 42,
  name: "jobpilot",
  description: "A job-search assistant.",
  html_url: "https://github.com/alex/jobpilot",
  homepage: null,
  language: "TypeScript",
  topics: ["nextjs", "postgres"],
  created_at: "2025-01-15T10:00:00Z",
  pushed_at: "2026-01-01T10:00:00Z",
  fork: false,
  archived: false,
};

describe("GitHub portfolio provider", () => {
  it("accepts a username or GitHub profile URL", () => {
    expect(githubProfileInput.parse("alex")).toBe("alex");
    expect(githubProfileInput.parse("https://github.com/alex")).toBe("alex");
    expect(() => githubProfileInput.parse("https://example.com/alex")).toThrow();
  });

  it("maps public repositories to reviewable suggestions", async () => {
    const suggestions = await fetchGithubPortfolio("alex", {
      getJson: async () => [repo, { ...repo, id: 43, name: "fork", fork: true }],
    });
    expect(suggestions).toEqual([
      expect.objectContaining({
        source: "github",
        sourceId: "42",
        name: "jobpilot",
        skills: ["TypeScript", "nextjs", "postgres"],
        startMonth: "2025-01",
      }),
    ]);
  });

  it("accepts GitHub's blank homepage field as an absent link", async () => {
    const [suggestion] = await fetchGithubPortfolio("alex", {
      getJson: async () => [{ ...repo, homepage: "" }],
    });
    expect(suggestion.homepage).toBeNull();
  });

  it("does not suggest projects already represented in the profile", async () => {
    const [suggestion] = await fetchGithubPortfolio("alex", { getJson: async () => [repo] });
    expect(
      excludeExistingProjects([suggestion], [{ name: "Other", url: suggestion.sourceUrl }]),
    ).toEqual([]);
    expect(excludeExistingProjects([suggestion], [{ name: suggestion.name, url: null }])).toEqual(
      [],
    );
  });
});
