import { z } from "zod";

export const DISCOVERY_PROVIDERS = ["arbeitnow", "remotive"] as const;
export type DiscoveryProvider = (typeof DISCOVERY_PROVIDERS)[number];

export type JobDiscoveryQuery = {
  query?: string;
  location?: string;
  remote?: boolean;
  page?: number;
};

export type DiscoveredJob = {
  provider: DiscoveryProvider;
  providerId: string;
  title: string;
  company: string;
  location: string;
  description: string;
  sourceUrl: string;
  remote: boolean;
  tags: string[];
  publishedAt: Date | null;
};

export const discoveredJobSchema = z
  .object({
    provider: z.enum(DISCOVERY_PROVIDERS),
    providerId: z.string().min(1).max(300),
    title: z.string().min(1).max(200),
    company: z.string().max(200),
    location: z.string().max(200),
    description: z.string().max(20_000),
    sourceUrl: z.url(),
    remote: z.boolean(),
    tags: z.array(z.string().max(100)).max(50),
    publishedAt: z.coerce.date().nullable(),
  })
  .superRefine((value, ctx) => {
    const url = new URL(value.sourceUrl);
    const expectedHost = value.provider === "arbeitnow" ? "www.arbeitnow.com" : "remotive.com";
    if (
      url.protocol !== "https:" ||
      url.hostname !== expectedHost ||
      url.username ||
      url.password ||
      url.port
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceUrl"],
        message: "The discovery source URL does not match its provider.",
      });
    }
  });

export type JobDiscoveryResult = {
  provider: DiscoveryProvider;
  jobs: DiscoveredJob[];
  page: number;
  hasMore: boolean;
};

export interface JobDiscoveryProvider {
  readonly name: DiscoveryProvider;
  search(query: JobDiscoveryQuery): Promise<JobDiscoveryResult>;
}

export const arbeitnowResponseSchema = z.object({
  data: z
    .array(
      z.object({
        slug: z.string().min(1).max(300),
        title: z.string().min(1).max(500),
        company_name: z.string().max(300).nullish(),
        description: z.string().max(500_000).nullish(),
        location: z.string().max(300).nullish(),
        remote: z.union([z.boolean(), z.string()]).nullish(),
        tags: z.array(z.string().max(100)).max(100).nullish(),
        url: z.string().url(),
        created_at: z.union([z.number(), z.string()]).nullish(),
      }),
    )
    .max(100),
  links: z.record(z.string(), z.unknown()).optional(),
});

export const remotiveResponseSchema = z.object({
  jobs: z
    .array(
      z.object({
        id: z.union([z.number(), z.string()]),
        title: z.string().min(1).max(500),
        company_name: z.string().max(300).nullish(),
        description: z.string().max(500_000).nullish(),
        candidate_required_location: z.string().max(500).nullish(),
        tags: z.array(z.string().max(100)).max(100).nullish(),
        url: z.string().url(),
        publication_date: z.string().nullish(),
      }),
    )
    .max(100),
});
