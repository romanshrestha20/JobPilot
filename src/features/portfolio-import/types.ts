import { z } from "zod";

export const PORTFOLIO_SOURCES = ["github"] as const;
export type PortfolioSource = (typeof PORTFOLIO_SOURCES)[number];

export type PortfolioSuggestion = {
  source: PortfolioSource;
  sourceId: string;
  sourceUrl: string;
  sourceUpdatedAt: Date;
  name: string;
  description: string | null;
  contribution: string | null;
  skills: string[];
  startMonth: string | null;
  endMonth: string | null;
  homepage: string | null;
};

export const portfolioSuggestionSchema = z.object({
  source: z.literal("github"),
  sourceId: z.string().min(1).max(200),
  sourceUrl: z.url().refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.hostname.toLowerCase() === "github.com" &&
        !url.username &&
        !url.password &&
        !url.port
      );
    } catch {
      return false;
    }
  }, "GitHub source URL required."),
  sourceUpdatedAt: z.coerce.date(),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).nullable(),
  contribution: z.string().max(500).nullable(),
  skills: z.array(z.string().max(80)).max(50),
  startMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullable(),
  endMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullable(),
  homepage: z
    .url()
    .refine(
      (value) => value.startsWith("https://") || value.startsWith("http://"),
      "Invalid project link.",
    )
    .nullable(),
});

export const githubProfileInput = z
  .string()
  .trim()
  .min(1, "Enter a GitHub username or profile link.")
  .max(200)
  .transform((value) => {
    if (!value.includes("/")) return value;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return "";
      const [username] = url.pathname.split("/").filter(Boolean);
      return username ?? "";
    } catch {
      return "";
    }
  })
  .pipe(z.string().regex(/^[A-Za-z0-9-]{1,39}$/, "Enter a valid GitHub username."));

export type ExistingProject = {
  name: string;
  url: string | null;
};

const normalize = (value: string) => value.trim().toLowerCase().replace(/\/$/, "");

/** Removes suggestions already represented in the user's profile. */
export function excludeExistingProjects(
  suggestions: readonly PortfolioSuggestion[],
  existing: readonly ExistingProject[],
): PortfolioSuggestion[] {
  const urls = new Set(
    existing.flatMap((project) => (project.url ? [normalize(project.url)] : [])),
  );
  const names = new Set(existing.map((project) => normalize(project.name)));
  return suggestions.filter(
    (suggestion) =>
      !urls.has(normalize(suggestion.sourceUrl)) && !names.has(normalize(suggestion.name)),
  );
}
