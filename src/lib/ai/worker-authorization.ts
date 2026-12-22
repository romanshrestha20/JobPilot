import type { AiConsentRepository, CandidateAiPurpose } from "./consent";
import { authorizeCandidateRoute } from "./consent";
import { resolveTaskRouting } from "./task-routing";
import type { AiTask } from "./types";

export type CandidateTask = Exclude<AiTask, "extract_job_requirements">;

export function createWorkerCandidateAuthorization(args: {
  consent: AiConsentRepository;
  routing: Parameters<typeof resolveTaskRouting>[0];
  cloudApproved: boolean;
  localTestMode: boolean;
  syntheticMode: boolean;
}) {
  return async (userId: string, task: CandidateTask): Promise<void> => {
    const route = resolveTaskRouting(args.routing)[task];
    if (args.syntheticMode && args.localTestMode && route.provider === "ollama") return;
    const row = await args.consent.findActive(userId, task as CandidateAiPurpose);
    const authorization = authorizeCandidateRoute(route, row, {
      cloudApproved: args.cloudApproved,
      localTestMode: args.localTestMode,
    });
    if (!authorization.allowed) {
      throw new Error(`candidate_ai_${authorization.reason}`);
    }
    return;
  };
}
