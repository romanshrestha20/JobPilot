import { z } from "zod";

export const CANDIDATE_DATA_PROVIDERS = ["gemini", "groq", "ollama"] as const;
export type CandidateDataProvider = (typeof CANDIDATE_DATA_PROVIDERS)[number];

export const candidateProviderPolicySchema = z.strictObject({
  enabledProviders: z.array(z.enum(CANDIDATE_DATA_PROVIDERS)).max(3).default([]),
  approvedCloudProviders: z
    .array(z.enum(["gemini", "groq"]))
    .max(2)
    .default([]),
  userConsentRequired: z.literal(true).default(true),
});
export type CandidateProviderPolicy = z.infer<typeof candidateProviderPolicySchema>;

export const candidateProviderConsentSchema = z.strictObject({
  provider: z.enum(CANDIDATE_DATA_PROVIDERS),
  purpose: z.literal("candidate_onboarding"),
  policyVersion: z.string().trim().min(1).max(40),
  consentedAt: z.date(),
});
export type CandidateProviderConsent = z.infer<typeof candidateProviderConsentSchema>;

export const DEFAULT_CANDIDATE_PROVIDER_POLICY: CandidateProviderPolicy = {
  enabledProviders: [],
  approvedCloudProviders: [],
  userConsentRequired: true,
};

export type ProviderAuthorization =
  | { allowed: true; provider: CandidateDataProvider }
  | { allowed: false; reason: "provider_disabled" | "privacy_not_approved" | "consent_required" };

export function authorizeCandidateDataProvider(
  provider: CandidateDataProvider,
  policy: CandidateProviderPolicy = DEFAULT_CANDIDATE_PROVIDER_POLICY,
  consent?: CandidateProviderConsent,
): ProviderAuthorization {
  if (!policy.enabledProviders.includes(provider))
    return { allowed: false, reason: "provider_disabled" };
  if (
    (provider === "gemini" || provider === "groq") &&
    !policy.approvedCloudProviders.includes(provider)
  ) {
    return { allowed: false, reason: "privacy_not_approved" };
  }
  if (
    policy.userConsentRequired &&
    (!consent || consent.provider !== provider || consent.purpose !== "candidate_onboarding")
  ) {
    return { allowed: false, reason: "consent_required" };
  }
  return { allowed: true, provider };
}
