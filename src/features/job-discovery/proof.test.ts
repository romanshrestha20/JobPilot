import { describe, expect, it } from "vitest";
import { createDiscoveryProof, verifyDiscoveryProof } from "./proof";
import type { DiscoveredJob } from "./types";

const job: DiscoveredJob = {
  provider: "remotive",
  providerId: "42",
  title: "Engineer",
  company: "Example",
  location: "Worldwide",
  description: "Build systems.",
  sourceUrl: "https://remotive.com/remote-jobs/software-dev/engineer-42",
  remote: true,
  tags: ["TypeScript"],
  publishedAt: new Date("2026-12-01T10:00:00Z"),
};

describe("discovery result proof", () => {
  it("accepts an unchanged server result and rejects edited content", () => {
    const proof = createDiscoveryProof(job, "secret");
    expect(verifyDiscoveryProof(job, proof, "secret")).toBe(true);
    expect(verifyDiscoveryProof({ ...job, title: "Forged" }, proof, "secret")).toBe(false);
    expect(verifyDiscoveryProof(job, proof, "different-secret")).toBe(false);
  });
});
