import { describe, expect, it } from "vitest";
import {
  DEFAULT_CANDIDATE_PROVIDER_POLICY,
  authorizeCandidateDataProvider,
  candidateProviderConsentSchema,
  candidateProviderPolicySchema,
} from "./provider-policy";

describe("candidate-data provider policy", () => {
  it("disables all providers by default", () => {
    expect(DEFAULT_CANDIDATE_PROVIDER_POLICY.enabledProviders).toEqual([]);
    expect(authorizeCandidateDataProvider("gemini")).toEqual({
      allowed: false,
      reason: "provider_disabled",
    });
  });

  it("requires both enablement, privacy approval and consent for cloud providers", () => {
    const policy = candidateProviderPolicySchema.parse({
      enabledProviders: ["gemini"],
      approvedCloudProviders: [],
    });
    const consent = candidateProviderConsentSchema.parse({
      provider: "gemini",
      purpose: "candidate_onboarding",
      policyVersion: "candidate-onboarding.v1",
      consentedAt: new Date(),
    });
    expect(authorizeCandidateDataProvider("gemini", policy, consent)).toEqual({
      allowed: false,
      reason: "privacy_not_approved",
    });
    expect(
      authorizeCandidateDataProvider(
        "gemini",
        { ...policy, approvedCloudProviders: ["gemini"] },
        consent,
      ),
    ).toEqual({ allowed: true, provider: "gemini" });
  });

  it("requires matching purpose and provider consent", () => {
    const policy = candidateProviderPolicySchema.parse({
      enabledProviders: ["ollama"],
    });
    expect(authorizeCandidateDataProvider("ollama", policy)).toEqual({
      allowed: false,
      reason: "consent_required",
    });
  });
});
