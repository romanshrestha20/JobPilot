import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway } from "@/lib/ai/types";
import { log } from "@/lib/log";
import { evidenceSchema, validateEvidence } from "./evidence";
import { onboardingResponseSchema } from "./conversation-contracts";
import { canRetryOnboardingFailure, onboardingTurnPayloadSchema } from "./queue-contract";
import type { createOnboardingRepository } from "./repository";
import { ONBOARDING_SYSTEM, onboardingPrompt } from "./prompt";

export type OnboardingProcessorDeps = {
  repository: ReturnType<typeof createOnboardingRepository>;
  getGateway: (task?: "onboarding_conversation") => AiGateway;
  authorizeCandidateData?: (userId: string, task: "onboarding_conversation") => Promise<void>;
  llmTimeoutMs: number;
};

export function createOnboardingProcessor(deps: OnboardingProcessorDeps) {
  return {
    async process(rawPayload: unknown) {
      const parsed = onboardingTurnPayloadSchema.safeParse(rawPayload);
      if (!parsed.success) return { kind: "skipped" as const };
      const { turnId, userId } = parsed.data;
      const claimed = await deps.repository.claimTurn(userId, turnId);
      if (!claimed) return { kind: "skipped" as const };
      const loaded = await deps.repository.loadTurn(userId, turnId);
      if (!loaded) return { kind: "skipped" as const };
      let gateway: AiGateway;
      try {
        await deps.authorizeCandidateData?.(userId, "onboarding_conversation");
        gateway = deps.getGateway("onboarding_conversation");
      } catch (error) {
        if (error instanceof LocalModelRequiredError) {
          await deps.repository.failTurn(userId, turnId, "model_unavailable");
          return { kind: "failed" as const };
        }
        if (error instanceof Error && error.message.startsWith("candidate_ai_")) {
          await deps.repository.failTurn(userId, turnId, "privacy_consent_required");
          return { kind: "failed" as const };
        }
        throw error;
      }
      const result = await gateway.generateStructured({
        task: "onboarding_conversation",
        system: ONBOARDING_SYSTEM,
        user: onboardingPrompt(loaded.messages),
        sourceText: loaded.messages.map((message) => message.content).join("\n"),
        schema: onboardingResponseSchema,
        temperature: 0,
        maxOutputTokens: 2_500,
      });
      if (!result.ok) {
        const failureCode = result.code === "too_long" ? "invalid_output" : result.code;
        // `attempts` includes the current claim; the retry contract counts failures before
        // the current attempt, so maxRetries=2 permits attempts 1, 2 and 3.
        if (canRetryOnboardingFailure(failureCode, Math.max(0, (claimed.attempts ?? 1) - 1))) {
          await deps.repository.retryTurn(userId, turnId, failureCode);
          return { kind: "retry" as const };
        }
        await deps.repository.failTurn(userId, turnId, "retries_exhausted");
        return { kind: "failed" as const };
      }
      const sources = loaded.messages
        .filter((message) => message.role === "user")
        .map((message) => ({ messageId: message.id, content: message.content }));
      const grounded = result.data.facts.every(
        (fact) =>
          evidenceSchema.safeParse(fact.evidence).success &&
          validateEvidence(fact.evidence, sources),
      );
      if (!grounded) {
        await deps.repository.failTurn(userId, turnId, "unsupported_content");
        return { kind: "failed" as const };
      }
      await deps.repository.completeTurn(userId, turnId, result.data);
      log.info({
        event: "onboarding.turn_completed",
        provider: result.meta.provider,
        durationMs: result.meta.latencyMs,
      });
      return { kind: "completed" as const };
    },
  };
}
