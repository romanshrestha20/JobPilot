import { z } from "zod";
import { createPublicJsonFetch } from "@/lib/net/public-json-fetch";
import type { PortfolioSuggestion } from "./types";

const githubRepo = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1).max(200),
  description: z.string().max(2_000).nullable(),
  html_url: z.string().url(),
  homepage: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().url().nullable(),
  ),
  language: z.string().max(100).nullable(),
  topics: z.array(z.string().max(100)).max(50),
  created_at: z.string().datetime(),
  pushed_at: z.string().datetime().nullable(),
  fork: z.boolean(),
  archived: z.boolean(),
});

const githubResponse = z.array(githubRepo).max(100);

const month = (value: string | null) => (value ? value.slice(0, 7) : null);

const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();

/**
 * Reads public repositories from GitHub's API. The provider is deliberately read-only: it does
 * not use an OAuth token, does not fetch repository contents, and returns reviewable suggestions.
 */
export async function fetchGithubPortfolio(
  username: string,
  options: { getJson?: (url: URL) => Promise<unknown> } = {},
): Promise<PortfolioSuggestion[]> {
  const getJson =
    options.getJson ??
    createPublicJsonFetch({ allowedHosts: ["api.github.com"], maxBytes: 2_000_000 });
  const response = await getJson(
    new URL(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&sort=updated`,
    ),
  );
  const repos = githubResponse.parse(response);
  return repos
    .filter((repo) => !repo.fork && !repo.archived)
    .map((repo) => {
      const skills = [
        ...new Set(
          [repo.language, ...repo.topics]
            .filter((value): value is string => Boolean(value))
            .map(clean),
        ),
      ];
      return {
        source: "github" as const,
        sourceId: String(repo.id),
        sourceUrl: repo.html_url,
        sourceUpdatedAt: new Date(repo.pushed_at ?? repo.created_at),
        name: clean(repo.name).slice(0, 120),
        description: repo.description ? clean(repo.description).slice(0, 1_000) : null,
        contribution: "Created and maintained this project",
        skills: skills.slice(0, 50),
        startMonth: month(repo.created_at),
        endMonth: null,
        homepage: repo.homepage,
      } satisfies PortfolioSuggestion;
    });
}
