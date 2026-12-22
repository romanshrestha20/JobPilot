import { z } from "zod";

export const ONBOARDING_SESSION_STATUSES = [
  "active",
  "paused",
  "skipped",
  "completed",
  "deleted",
] as const;
export type OnboardingSessionStatus = (typeof ONBOARDING_SESSION_STATUSES)[number];

export const ONBOARDING_METHODS = ["manual", "ai", "hybrid"] as const;
export type OnboardingMethod = (typeof ONBOARDING_METHODS)[number];

export const ONBOARDING_SECTIONS = [
  "personal",
  "preferences",
  "experience",
  "education",
  "skills",
  "projects",
  "certifications",
  "languages",
  "links",
  "review",
] as const;
export type OnboardingSection = (typeof ONBOARDING_SECTIONS)[number];

export const onboardingSessionIdSchema = z.uuid();

export const onboardingSessionSchema = z.strictObject({
  id: onboardingSessionIdSchema,
  userId: z.string().min(1),
  status: z.enum(ONBOARDING_SESSION_STATUSES),
  method: z.enum(ONBOARDING_METHODS),
  currentSection: z.enum(ONBOARDING_SECTIONS),
  privacyConsentAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  completedAt: z.date().nullable(),
  deletedAt: z.date().nullable(),
});
export type OnboardingSession = z.infer<typeof onboardingSessionSchema>;

const transitions: Record<OnboardingSessionStatus, readonly OnboardingSessionStatus[]> = {
  active: ["paused", "skipped", "completed", "deleted"],
  paused: ["active", "skipped", "deleted"],
  skipped: ["active", "completed", "deleted"],
  completed: ["deleted"],
  deleted: [],
};

export function canTransitionSession(
  from: OnboardingSessionStatus,
  to: OnboardingSessionStatus,
): boolean {
  return transitions[from].includes(to);
}

export function assertSessionTransition(
  from: OnboardingSessionStatus,
  to: OnboardingSessionStatus,
): void {
  if (!canTransitionSession(from, to)) {
    throw new Error("invalid_onboarding_session_transition");
  }
}

export type SessionRepositoryPort = {
  findForUser(userId: string, sessionId: string): Promise<OnboardingSession | null>;
  claimActiveTurn(sessionId: string, userId: string): Promise<boolean>;
  markDeleted(userId: string, sessionId: string): Promise<boolean>;
};
