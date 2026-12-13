import { createPublicJsonFetch } from "@/lib/net/public-json-fetch";
import { decodeEntities, htmlToText } from "@/features/job-intake/import/html-text";
import {
  arbeitnowResponseSchema,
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

const isRemote = (value: boolean | string | null | undefined, location: string) =>
  value === true ||
  (typeof value === "string" && value.toLowerCase() === "true") ||
  /remote/i.test(location);

const published = (value: number | string | null | undefined) => {
  if (value == null) return null;
  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export function createArbeitnowProvider(
  options: { getJson?: (url: URL) => Promise<unknown> } = {},
): JobDiscoveryProvider {
  const getJson = options.getJson ?? createPublicJsonFetch({ allowedHosts: ["www.arbeitnow.com"] });
  return {
    name: "arbeitnow",
    async search(query: JobDiscoveryQuery): Promise<JobDiscoveryResult> {
      const page = Math.max(1, Math.floor(query.page ?? 1));
      const url = new URL("https://www.arbeitnow.com/api/job-board-api");
      url.searchParams.set("page", String(page));
      const parsed = arbeitnowResponseSchema.parse(await getJson(url));
      const needle = query.query?.trim().toLowerCase();
      const location = query.location?.trim().toLowerCase();
      const jobs: DiscoveredJob[] = parsed.data
        .map((job) => {
          const title = clean(job.title);
          const company = clean(job.company_name ?? "");
          const jobLocation = clean(job.location ?? "");
          return {
            provider: "arbeitnow" as const,
            providerId: job.slug,
            title,
            company,
            location: jobLocation,
            description: clean(htmlToText(decodeEntities(job.description ?? ""))).slice(0, 20_000),
            sourceUrl: job.url,
            remote: isRemote(job.remote, jobLocation),
            tags: [...new Set((job.tags ?? []).map(clean).filter(Boolean))].slice(0, 50),
            publishedAt: published(job.created_at),
          };
        })
        .filter(
          (job) =>
            !needle ||
            `${job.title} ${job.company} ${job.description} ${job.tags.join(" ")}`
              .toLowerCase()
              .includes(needle),
        )
        .filter((job) => !location || job.location.toLowerCase().includes(location))
        .filter((job) => query.remote === undefined || job.remote === query.remote);
      return { provider: "arbeitnow", jobs, page, hasMore: parsed.data.length > 0 };
    },
  };
}
