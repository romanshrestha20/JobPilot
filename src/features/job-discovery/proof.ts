import { createHmac, timingSafeEqual } from "node:crypto";
import type { DiscoveredJob } from "./types";

const canonical = (job: DiscoveredJob) =>
  JSON.stringify({
    provider: job.provider,
    providerId: job.providerId,
    title: job.title,
    company: job.company,
    location: job.location,
    description: job.description,
    sourceUrl: job.sourceUrl,
    remote: job.remote,
    tags: job.tags,
    publishedAt: job.publishedAt?.toISOString() ?? null,
  });

export function createDiscoveryProof(job: DiscoveredJob, secret: string): string {
  return createHmac("sha256", secret).update(canonical(job)).digest("base64url");
}

export function verifyDiscoveryProof(job: DiscoveredJob, proof: string, secret: string): boolean {
  const expected = Buffer.from(createDiscoveryProof(job, secret));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
