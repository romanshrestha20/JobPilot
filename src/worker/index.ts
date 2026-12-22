/**
 * Worker process entry: `pnpm worker`. Runs the job-analysis queue handler and stale-run
 * recovery. It is a separate process from the web server and must never be started against a
 * database you do not want pg-boss to install its own `pgboss` schema into.
 *
 * Feature code imports `server-only`, so the process runs with the `react-server` condition
 * (see the `worker` script) and reads `.env` itself because Next.js is not loading it.
 */
import "./preflight";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  ANALYSIS_QUEUE_NAME,
  ANALYSIS_RETRY_DELAY_MAX_SECONDS,
  ANALYSIS_RETRY_DELAY_SECONDS,
  ANALYSIS_RETRY_LIMIT,
  analysisExpireInSeconds,
  createAnalysisProcessor,
  createAnalysisQueue,
  createAnalysisRepository,
  createStaleRecovery,
  extractJobRequirements,
} from "@/features/job-analysis";
import {
  DRAFT_QUEUE_NAME,
  DRAFT_RETRY_DELAY_MAX_SECONDS,
  DRAFT_RETRY_DELAY_SECONDS,
  DRAFT_RETRY_LIMIT,
  createDraftProcessor,
  createDraftQueue,
  createDraftRepository,
  createDraftSources,
  createStaleRecovery as createDraftStaleRecovery,
  draftExpireInSeconds,
  findSkillKeys,
} from "@/features/job-drafts";
import {
  CV_MAX_ATTEMPTS,
  CV_QUEUE_NAME,
  CV_RETRY_DELAY_MAX_SECONDS,
  CV_RETRY_DELAY_SECONDS,
  createCvImportWorker,
  cvExpireInSeconds,
} from "@/features/cv-import/processing";
import {
  ACCOUNT_DELETION_QUEUE_NAME,
  ACCOUNT_DELETION_RETRY_DELAY_MAX_SECONDS,
  ACCOUNT_DELETION_RETRY_DELAY_SECONDS,
  ACCOUNT_DELETION_RETRY_LIMIT,
} from "@/features/account-deletion/domain";
import { createAccountDeletionWorker } from "@/features/account-deletion/processing";
import {
  ONBOARDING_EXPIRE_SECONDS,
  ONBOARDING_QUEUE_NAME,
  ONBOARDING_RETRY_DELAY_MAX_SECONDS,
  ONBOARDING_RETRY_DELAY_SECONDS,
  ONBOARDING_RETRY_LIMIT,
  createOnboardingRecovery,
  createOnboardingProcessor,
  createOnboardingRepository,
} from "@/features/candidate-onboarding";
import { createJobTextReader } from "@/features/job-intake/reader";
import { createCandidateGateway } from "@/lib/ai";
import { createAiConsentRepository } from "@/lib/ai-consent-repository";
import { createWorkerCandidateAuthorization } from "@/lib/ai/worker-authorization";
import { env } from "@/lib/env";
import { resolvePersistedJobAnalysisRoute } from "@/lib/ai/task-routing";
import { snapshotForTask } from "@/lib/ai/provider-snapshot";
import { log } from "@/lib/log";
import { createConfiguredScanner } from "@/lib/malware-scan";
import { createWorkerQueue } from "@/lib/queue";
import { createConfiguredStorage } from "@/lib/storage";
import { createAnalysisWorker } from "./analysis-worker";

async function main() {
  const analysisRoute = resolvePersistedJobAnalysisRoute({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    jobAnalysisProvider: env.JOB_ANALYSIS_PROVIDER,
    jobAnalysisModel: env.JOB_ANALYSIS_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_MODEL,
  });
  // Own pools, sized for the worker, separate from the web application's.
  const client = postgres(env.DATABASE_URL, { max: 4 });
  const db = drizzle(client);

  const repository = createAnalysisRepository(db);
  const consentRepository = createAiConsentRepository(db);
  const candidateRouting = {
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    jobAnalysisProvider: env.JOB_ANALYSIS_PROVIDER,
    jobAnalysisModel: env.JOB_ANALYSIS_MODEL,
    cvExtractionProvider: env.CV_EXTRACTION_PROVIDER,
    cvExtractionModel: env.CV_EXTRACTION_MODEL,
    cvTailoringProvider: env.CV_TAILORING_PROVIDER,
    cvTailoringModel: env.CV_TAILORING_MODEL,
    coverLetterProvider: env.COVER_LETTER_PROVIDER,
    coverLetterModel: env.COVER_LETTER_MODEL,
    onboardingProvider: env.ONBOARDING_PROVIDER,
    onboardingModel: env.ONBOARDING_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_MODEL,
  };
  const authorizeCandidateData = createWorkerCandidateAuthorization({
    consent: consentRepository,
    routing: candidateRouting,
    cloudApproved: env.CANDIDATE_CLOUD_AI_APPROVED,
    localTestMode: env.NODE_ENV === "test" || env.NODE_ENV === "development",
    syntheticMode: env.CANDIDATE_AI_SYNTHETIC_MODE,
  });
  const queue = createWorkerQueue({
    connectionString: env.DATABASE_URL,
    maxConnections: 4,
    onError: () => log.error({ event: "queue.error", code: "queue_error" }),
  });

  const processor = createAnalysisProcessor({
    repository,
    jobs: createJobTextReader(db),
    extract: extractJobRequirements,
    // The same setting `extractJobRequirements` is built from, so the check matches the call.
    provider: analysisRoute.provider,
    snapshot: snapshotForTask(analysisRoute),
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
  });
  const recovery = createStaleRecovery({
    repository,
    // Recovery only needs to send; the worker's own queue client does that.
    queue: createAnalysisQueue({
      send: (name, payload, options) => queue.send(name, payload, options),
    }),
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
  });

  // Job drafts: the processor reads the profile as the run's owner and talks only to a verified
  // local Ollama. The queue message it receives carries ids only.
  const draftRepository = createDraftRepository(db);
  const draftProcessor = createDraftProcessor({
    repository: draftRepository,
    sources: createDraftSources(db),
    getGateway: (task) => createCandidateGateway(task ?? "draft_cover_letter"),
    authorizeCandidateData,
    findSkillKeys,
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
  });
  const draftRecovery = createDraftStaleRecovery({
    repository: draftRepository,
    queue: createDraftQueue({
      send: (name, payload, options) => queue.send(name, payload, options),
    }),
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
  });

  // CV import (ADR 0017): only when storage is configured. The processor scans, parses in a
  // bounded thread and calls only the verified-local Ollama.
  const storage = createConfiguredStorage(env);
  const cvImport = storage
    ? createCvImportWorker({
        db,
        storage,
        scanner: createConfiguredScanner(env),
        sender: { send: (name, payload, options) => queue.send(name, payload, options) },
        llmTimeoutMs: env.LLM_TIMEOUT_MS,
        authorizeCandidateData,
      })
    : null;
  const accountDeletion = createAccountDeletionWorker({
    db,
    storage,
    sender: { send: (name, payload, options) => queue.send(name, payload, options) },
  });
  const onboardingRepository = createOnboardingRepository(db);
  const onboardingProcessor = createOnboardingProcessor({
    repository: onboardingRepository,
    getGateway: () => createCandidateGateway("onboarding_conversation"),
    authorizeCandidateData,
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
  });

  const worker = createAnalysisWorker({
    queue,
    queueName: ANALYSIS_QUEUE_NAME,
    queueSettings: {
      policy: "short",
      retryLimit: ANALYSIS_RETRY_LIMIT,
      retryDelaySeconds: ANALYSIS_RETRY_DELAY_SECONDS,
      retryDelayMaxSeconds: ANALYSIS_RETRY_DELAY_MAX_SECONDS,
      expireInSeconds: analysisExpireInSeconds(env.LLM_TIMEOUT_MS),
    },
    processor,
    recovery,
    additional: [
      {
        label: "draft",
        queueName: DRAFT_QUEUE_NAME,
        queueSettings: {
          policy: "short",
          retryLimit: DRAFT_RETRY_LIMIT,
          retryDelaySeconds: DRAFT_RETRY_DELAY_SECONDS,
          retryDelayMaxSeconds: DRAFT_RETRY_DELAY_MAX_SECONDS,
          expireInSeconds: draftExpireInSeconds(env.LLM_TIMEOUT_MS),
        },
        processor: draftProcessor,
        recovery: draftRecovery,
      },
      ...(cvImport
        ? [
            {
              label: "cv",
              queueName: CV_QUEUE_NAME,
              queueSettings: {
                policy: "short" as const,
                retryLimit: CV_MAX_ATTEMPTS,
                retryDelaySeconds: CV_RETRY_DELAY_SECONDS,
                retryDelayMaxSeconds: CV_RETRY_DELAY_MAX_SECONDS,
                expireInSeconds: cvExpireInSeconds(env.LLM_TIMEOUT_MS),
              },
              processor: cvImport.processor,
              recovery: cvImport.recovery,
            },
          ]
        : []),
      {
        label: "account-deletion",
        queueName: ACCOUNT_DELETION_QUEUE_NAME,
        queueSettings: {
          policy: "short" as const,
          retryLimit: ACCOUNT_DELETION_RETRY_LIMIT,
          retryDelaySeconds: ACCOUNT_DELETION_RETRY_DELAY_SECONDS,
          retryDelayMaxSeconds: ACCOUNT_DELETION_RETRY_DELAY_MAX_SECONDS,
          expireInSeconds: 300,
        },
        processor: accountDeletion.processor,
        recovery: accountDeletion.recovery,
      },
      {
        label: "onboarding",
        queueName: ONBOARDING_QUEUE_NAME,
        queueSettings: {
          policy: "short",
          retryLimit: ONBOARDING_RETRY_LIMIT,
          retryDelaySeconds: ONBOARDING_RETRY_DELAY_SECONDS,
          retryDelayMaxSeconds: ONBOARDING_RETRY_DELAY_MAX_SECONDS,
          expireInSeconds: ONBOARDING_EXPIRE_SECONDS,
        },
        processor: onboardingProcessor,
        recovery: createOnboardingRecovery({
          repository: onboardingRepository,
          queue: {
            enqueue: (payload) =>
              queue.send(ONBOARDING_QUEUE_NAME, payload, { singletonKey: payload.turnId }),
          },
          staleAfterMs: ONBOARDING_EXPIRE_SECONDS * 1000,
        }),
      },
    ],
    logger: log,
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await worker.stop();
      await client.end({ timeout: 5 });
      process.exit(0);
    } catch {
      log.error({ event: "worker.shutdown_failed", code: "shutdown_failed" });
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  await worker.start();
}

main().catch(() => {
  // No error text: it could carry a connection string.
  log.error({ event: "worker.start_failed", code: "start_failed" });
  process.exit(1);
});
