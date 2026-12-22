import { describe, expect, it } from "vitest";
import { authorizeCandidateRoute } from "./consent";
import type { TaskRoutingEntry } from "./task-routing";

const route: TaskRoutingEntry = {
  task: "draft_cover_letter",
  dataClassification: "candidate_data",
  provider: "gemini",
  model: "gemini-2.5-flash",
  policyVersion: "cloud-routing-v1",
};

const consent = {
  purpose: "draft_cover_letter" as const,
  provider: "gemini" as const,
  policyVersion: "cloud-routing-v1",
  grantedAt: new Date("2026-01-01T00:00:00Z"),
  revokedAt: null,
};

describe("candidate AI authorization", () => {
  it("fails closed when cloud processing is not approved", () => {
    expect(
      authorizeCandidateRoute(route, consent, { cloudApproved: false, localTestMode: false }),
    ).toEqual({
      allowed: false,
      reason: "provider_not_eligible",
    });
  });

  it("requires matching purpose, provider and policy", () => {
    expect(
      authorizeCandidateRoute(route, null, { cloudApproved: true, localTestMode: false }),
    ).toMatchObject({
      allowed: false,
      reason: "consent_required",
    });
    expect(
      authorizeCandidateRoute(
        route,
        { ...consent, policyVersion: "old-policy" },
        { cloudApproved: true, localTestMode: false },
      ),
    ).toMatchObject({ allowed: false, reason: "consent_mismatch" });
  });

  it("rejects revoked consent before a provider call", () => {
    expect(
      authorizeCandidateRoute(
        route,
        { ...consent, revokedAt: new Date("2026-01-02T00:00:00Z") },
        { cloudApproved: true, localTestMode: false },
      ),
    ).toEqual({ allowed: false, reason: "consent_revoked" });
  });

  it("allows only an active matching consent record", () => {
    expect(
      authorizeCandidateRoute(route, consent, { cloudApproved: true, localTestMode: false }),
    ).toEqual({
      allowed: true,
      consent,
    });
  });
});
