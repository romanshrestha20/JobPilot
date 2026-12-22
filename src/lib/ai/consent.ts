import type { AiDataClassification, TaskRoutingEntry } from "./task-routing";
import type { AiTask, ProviderName } from "./types";

export const CANDIDATE_AI_PURPOSES = [
  "extract_cv_profile",
  "draft_cv_tailoring",
  "draft_cover_letter",
  "onboarding_conversation",
] as const satisfies readonly AiTask[];
export type CandidateAiPurpose = (typeof CANDIDATE_AI_PURPOSES)[number];

export type CandidateAiConsent = {
  purpose: CandidateAiPurpose;
  provider: Exclude<ProviderName, "demo">;
  policyVersion: string;
  grantedAt: Date;
  revokedAt: Date | null;
};

export type AiConsentRepository = {
  findActive(userId: string, purpose: CandidateAiPurpose): Promise<CandidateAiConsent | null>;
  grant(
    userId: string,
    consent: Pick<CandidateAiConsent, "purpose" | "provider" | "policyVersion">,
  ): Promise<unknown>;
  revoke(userId: string, purpose: CandidateAiPurpose): Promise<unknown>;
};

export type CandidateAiAuthorization =
  | { allowed: true; consent: CandidateAiConsent }
  | { allowed: false; reason: CandidateAiAuthorizationReason };

export type CandidateAiAuthorizationReason =
  | "not_candidate_data"
  | "disabled"
  | "provider_not_eligible"
  | "consent_required"
  | "consent_revoked"
  | "consent_mismatch";

export class CandidateAiUnavailableError extends Error {
  readonly code = "candidate_ai_unavailable" as const;

  constructor(public readonly reason: CandidateAiAuthorizationReason) {
    super(
      "Candidate-data AI processing is unavailable until the required privacy authorization is active.",
    );
    this.name = "CandidateAiUnavailableError";
  }
}

export function authorizeCandidateRoute(
  route: TaskRoutingEntry,
  consent: CandidateAiConsent | null,
  options: { cloudApproved: boolean; localTestMode: boolean },
): CandidateAiAuthorization {
  if (route.dataClassification !== ("candidate_data" satisfies AiDataClassification)) {
    return { allowed: false, reason: "not_candidate_data" };
  }
  if (route.provider === "disabled") return { allowed: false, reason: "disabled" };
  const isCloud = route.provider === "gemini" || route.provider === "groq";
  if (isCloud && !options.cloudApproved) {
    return { allowed: false, reason: "provider_not_eligible" };
  }
  if (route.provider === "ollama" && !options.localTestMode) {
    return { allowed: false, reason: "provider_not_eligible" };
  }
  if (!consent) return { allowed: false, reason: "consent_required" };
  if (consent.revokedAt) return { allowed: false, reason: "consent_revoked" };
  if (consent.purpose !== route.task || consent.provider !== route.provider) {
    return { allowed: false, reason: "consent_mismatch" };
  }
  if (consent.policyVersion !== route.policyVersion) {
    return { allowed: false, reason: "consent_mismatch" };
  }
  return { allowed: true, consent };
}
