import { createPublicJsonFetch } from "@/lib/net/public-json-fetch";
import { decodeEntities, htmlToText } from "@/features/job-intake/import/html-text";
import {
  remotiveResponseSchema,
  type DiscoveredJob,
  type JobDiscoveryProvider,
  type JobDiscoveryQuery,
  type JobDiscoveryResult,
} from "./types";

const clean = (value: string) =>
  decodeEntities(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function createRemotiveProvider(
  options: { getJson?: (url: URL) => Promise<unknown> } = {},
): JobDiscoveryProvider {
  const getJson = options.getJson ?? createPublicJsonFetch({ allowedHosts: ["remotive.com"] });
  return {
    name: "remotive",
    async search(query: JobDiscoveryQuery): Promise<JobDiscoveryResult> {
      const url = new URL("https://remotive.com/api/remote-jobs");
      url.searchParams.set("limit", "100");
      if (query.query?.trim()) url.searchParams.set("search", query.query.trim());
      const parsed = remotiveResponseSchema.parse(await getJson(url));
      const location = query.location?.trim().toLowerCase();
      const jobs: DiscoveredJob[] = parsed.jobs
        .map((job) => {
          const jobLocation = clean(job.candidate_required_location ?? "Worldwide");
          return {
            provider: "remotive" as const,
            providerId: String(job.id),
            title: clean(job.title),
            company: clean(job.company_name ?? ""),
            location: jobLocation,
            description: clean(htmlToText(decodeEntities(job.description ?? ""))).slice(0, 20_000),
            sourceUrl: job.url,
            remote: true,
            tags: [...new Set((job.tags ?? []).map(clean).filter(Boolean))].slice(0, 50),
            publishedAt:
              job.publication_date && !Number.isNaN(new Date(job.publication_date).getTime())
                ? new Date(job.publication_date)
                : null,
          };
        })
        .filter((job) => !location || job.location.toLowerCase().includes(location));
      return { provider: "remotive", jobs, page: 1, hasMore: false };
    },
  };
}
