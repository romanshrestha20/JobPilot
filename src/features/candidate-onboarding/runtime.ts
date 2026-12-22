import "server-only";
import { db } from "@/lib/db";
import { createOnboardingRepository } from "./repository";
import { createOnboardingService } from "./service";
import { createOnboardingQueue } from "./queue";
import { createProducerQueue } from "@/lib/queue";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { createSuggestionApplication } from "./apply";
import { resolveTaskRouting } from "@/lib/ai/task-routing";
import { snapshotForTask } from "@/lib/ai/provider-snapshot";
import { onboardingUserMessageSchema } from "./conversation";

const service = createOnboardingService(createOnboardingRepository(db));
const repository = createOnboardingRepository(db);
const applySuggestions = createSuggestionApplication(db);
const queue = createOnboardingQueue(
  createProducerQueue({
    connectionString: env.DATABASE_URL,
    maxConnections: 2,
    onError: () => log.error({ event: "queue.error", code: "queue_error" }),
  }),
);

export const startOrResumeMyOnboarding = service.startOrResume;
export const getMyOnboarding = service.get;
export const setMyOnboardingSection = service.setSection;
export const transitionMyOnboarding = service.transition;
export const listMyOnboardingMessages = service.listMessages;
export const listMyOnboardingTurns = (user: { id: string }, sessionId: string) =>
  repository.listTurns(user.id, sessionId);
export const listMyOnboardingSuggestions = (user: { id: string }, sessionId: string) =>
  repository.listSuggestions(user.id, sessionId);
export const reviewMyOnboardingSuggestion = (
  user: { id: string },
  suggestionId: string,
  status: "accepted" | "edited" | "rejected",
  value?: unknown,
) => repository.reviewSuggestion(user.id, suggestionId, status, value);
export const applyMyOnboardingSuggestions = (
  user: { id: string },
  sessionId: string,
  ids: string[],
) => applySuggestions.apply(user.id, sessionId, ids);
export async function consentAndSubmitOnboardingTurn(
  user: { id: string },
  sessionId: string,
  content: string,
) {
  const parsedContent = onboardingUserMessageSchema.safeParse(content);
  if (!parsedContent.success) return null;
  const session = await repository.consent(user.id, sessionId);
  if (!session) return null;
  const created = await repository.createTurn(
    user.id,
    sessionId,
    parsedContent.data,
    snapshotForTask(
      resolveTaskRouting({
        legacyProvider: env.LLM_PROVIDER,
        legacyModel: env.LLM_MODEL,
        onboardingProvider: env.ONBOARDING_PROVIDER,
        onboardingModel: env.ONBOARDING_MODEL,
        geminiModel: env.GEMINI_MODEL,
        groqModel: env.GROQ_MODEL,
        ollamaModel: env.LLM_DRAFT_MODEL ?? env.LLM_MODEL,
      }).onboarding_conversation,
    ),
  );
  if (!created) return null;
  try {
    await queue.enqueue({ turnId: created.turn.id, sessionId, userId: user.id });
  } catch {
    await repository.failTurn(user.id, created.turn.id, "enqueue_failed");
    return null;
  }
  return created.turn;
}
