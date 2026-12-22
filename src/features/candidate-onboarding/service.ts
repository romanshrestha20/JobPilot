import {
  assertSessionTransition,
  onboardingSessionIdSchema,
  type OnboardingMethod,
  type OnboardingSection,
  type OnboardingSessionStatus,
} from "./session";
import type { createOnboardingRepository } from "./repository";

export function createOnboardingService(repository: ReturnType<typeof createOnboardingRepository>) {
  return {
    startOrResume: (user: { id: string }, method: OnboardingMethod) =>
      repository.startOrResume(user.id, method),
    async get(user: { id: string }, sessionId: string) {
      if (!onboardingSessionIdSchema.safeParse(sessionId).success) return null;
      return repository.findForUser(user.id, sessionId);
    },
    async setSection(user: { id: string }, sessionId: string, section: OnboardingSection) {
      if (!onboardingSessionIdSchema.safeParse(sessionId).success) return null;
      return repository.setSection(user.id, sessionId, section);
    },
    async transition(user: { id: string }, sessionId: string, status: OnboardingSessionStatus) {
      if (!onboardingSessionIdSchema.safeParse(sessionId).success) return null;
      const current = await repository.findForUser(user.id, sessionId);
      if (!current) return null;
      assertSessionTransition(current.status as OnboardingSessionStatus, status);
      return repository.transition(user.id, sessionId, status);
    },
    listMessages: (user: { id: string }, sessionId: string) =>
      repository.listMessages(user.id, sessionId),
  };
}
