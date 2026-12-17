import "server-only";
import {
  createDraftQueue,
  createDraftRepository,
  createDraftService,
  createDraftSources,
} from "@/features/job-drafts";
import { checkConfiguredDraftModel } from "@/lib/ai";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { createProducerQueue } from "@/lib/queue";
import { resolveTaskRouting } from "@/lib/ai/task-routing";
import { snapshotForTask } from "@/lib/ai/provider-snapshot";

/**
 * Composition root for the web side of job drafts: binds the database, the owner-scoped sources
 * and the queue producer to the request service. The producer only sends `{ draftId, userId }`;
 * the worker owns the queue schema, reloads everything from the database and talks to the model.
 * The web process never calls a model for drafts. Cached on `globalThis` so dev hot reloads do
 * not open a new connection pool each time.
 */
const cache = globalThis as typeof globalThis & {
  __jobpilotDraftService?: ReturnType<typeof createDraftService>;
};

export function getDraftService() {
  cache.__jobpilotDraftService ??= createDraftService({
    repository: createDraftRepository(db),
    sources: createDraftSources(db),
    queue: createDraftQueue(
      createProducerQueue({
        connectionString: env.DATABASE_URL,
        maxConnections: 2,
        // Never log the error itself: it can carry a connection string.
        onError: () => log.error({ event: "queue.error", code: "queue_error" }),
      }),
    ),
    modelCheck: () => {
      const check = checkConfiguredDraftModel();
      return check.ok ? { ok: true } : { ok: false, problem: check.problem };
    },
    snapshotForKind: (kind) => {
      const routes = resolveTaskRouting({
        legacyProvider: env.LLM_PROVIDER,
        legacyModel: env.LLM_MODEL,
        cvTailoringProvider: env.CV_TAILORING_PROVIDER,
        cvTailoringModel: env.CV_TAILORING_MODEL,
        coverLetterProvider: env.COVER_LETTER_PROVIDER,
        coverLetterModel: env.COVER_LETTER_MODEL,
        geminiModel: env.GEMINI_MODEL,
        groqModel: env.GROQ_MODEL,
        ollamaModel: env.LLM_DRAFT_MODEL ?? env.LLM_MODEL,
      });
      return snapshotForTask(
        routes[kind === "cv_tailoring" ? "draft_cv_tailoring" : "draft_cover_letter"],
      );
    },
  });
  return cache.__jobpilotDraftService;
}
