import "server-only";
import {
  createAnalysisQueue,
  createAnalysisRepository,
  createAnalysisService,
  isExternalProvider,
} from "@/features/job-analysis";
import { createJobTextReader } from "@/features/job-intake/reader";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { resolvePersistedJobAnalysisRoute } from "@/lib/ai/task-routing";
import { snapshotForTask } from "@/lib/ai/provider-snapshot";
import { log } from "@/lib/log";
import { createProducerQueue } from "@/lib/queue";

/**
 * Composition root for the web side of job analysis: binds the database, the owner-scoped job
 * reader and the queue producer to the request service. The producer only sends; the worker
 * process owns the queue schema. Cached on `globalThis` so dev hot reloads do not open a new
 * connection pool each time.
 */
const cache = globalThis as typeof globalThis & {
  __jobpilotAnalysisService?: ReturnType<typeof createAnalysisService>;
};

export function getAnalysisService() {
  const route = resolvePersistedJobAnalysisRoute({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    jobAnalysisProvider: env.JOB_ANALYSIS_PROVIDER,
    jobAnalysisModel: env.JOB_ANALYSIS_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_MODEL,
  });
  cache.__jobpilotAnalysisService ??= createAnalysisService({
    repository: createAnalysisRepository(db),
    jobs: createJobTextReader(db),
    queue: createAnalysisQueue(
      createProducerQueue({
        connectionString: env.DATABASE_URL,
        maxConnections: 2,
        // Never log the error itself: it can carry a connection string.
        onError: () => log.error({ event: "queue.error", code: "queue_error" }),
      }),
    ),
    provider: route.provider,
    snapshot: snapshotForTask(route),
  });
  return cache.__jobpilotAnalysisService;
}

/** Whether analysing sends the job text to Google, so each request needs the user's approval. */
export function analysisSendsJobTextExternally(): boolean {
  const route = resolvePersistedJobAnalysisRoute({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    jobAnalysisProvider: env.JOB_ANALYSIS_PROVIDER,
    jobAnalysisModel: env.JOB_ANALYSIS_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_MODEL,
  });
  return isExternalProvider(route.provider);
}
