import type { AiTask, ProviderAdapterName, ProviderName } from "./types";

export type AiDataClassification = "public_job" | "candidate_data";
export type TaskProviderName = ProviderAdapterName | "disabled";

export type TaskRoutingEntry = {
  task: AiTask;
  dataClassification: AiDataClassification;
  provider: TaskProviderName;
  model: string | null;
  policyVersion: string;
};

export type TaskRoutingConfig = {
  legacyProvider: ProviderAdapterName;
  legacyModel?: string;
  jobAnalysisProvider?: ProviderAdapterName;
  jobAnalysisModel?: string;
  cvExtractionProvider?: TaskProviderName;
  cvExtractionModel?: string;
  cvTailoringProvider?: TaskProviderName;
  cvTailoringModel?: string;
  coverLetterProvider?: TaskProviderName;
  coverLetterModel?: string;
  onboardingProvider?: TaskProviderName;
  onboardingModel?: string;
  geminiModel?: string;
  groqModel?: string;
  ollamaModel?: string;
};

/** Bumped whenever a routing or data-boundary decision changes. */
export const AI_ROUTING_POLICY_VERSION = "cloud-routing-v1";

const CANDIDATE_DATA_TASKS = new Set<AiTask>([
  "extract_cv_profile",
  "draft_cv_tailoring",
  "draft_cover_letter",
  "onboarding_conversation",
]);

export function dataClassificationForTask(task: AiTask): AiDataClassification {
  return CANDIDATE_DATA_TASKS.has(task) ? "candidate_data" : "public_job";
}

function modelFor(
  provider: TaskProviderName,
  requestedModel: string | undefined,
  config: TaskRoutingConfig,
): string | null {
  if (provider === "disabled" || provider === "demo") return null;
  if (requestedModel) return requestedModel;
  if (provider === "gemini") return config.geminiModel ?? null;
  if (provider === "groq") return config.groqModel ?? null;
  return config.ollamaModel ?? null;
}

function entry(
  task: AiTask,
  provider: TaskProviderName,
  requestedModel: string | undefined,
  config: TaskRoutingConfig,
): TaskRoutingEntry {
  return {
    task,
    dataClassification: dataClassificationForTask(task),
    provider,
    model: modelFor(provider, requestedModel, config),
    policyVersion: AI_ROUTING_POLICY_VERSION,
  };
}

/**
 * Resolves every task independently. Candidate-data defaults are disabled until a separate
 * privacy/consent approval; this function never turns them into a cloud route implicitly.
 */
export function resolveTaskRouting(config: TaskRoutingConfig): Record<AiTask, TaskRoutingEntry> {
  const jobProvider = config.jobAnalysisProvider ?? config.legacyProvider;
  // The legacy model is only inherited when the legacy provider is inherited. An explicit provider
  // must use its own model namespace, otherwise switching to Groq could silently use an Ollama or
  // Gemini model name.
  const jobModel =
    config.jobAnalysisModel ?? (config.jobAnalysisProvider ? undefined : config.legacyModel);
  return {
    extract_job_requirements: entry("extract_job_requirements", jobProvider, jobModel, config),
    extract_cv_profile: entry(
      "extract_cv_profile",
      config.cvExtractionProvider ?? "disabled",
      config.cvExtractionModel,
      config,
    ),
    draft_cv_tailoring: entry(
      "draft_cv_tailoring",
      config.cvTailoringProvider ?? "disabled",
      config.cvTailoringModel,
      config,
    ),
    draft_cover_letter: entry(
      "draft_cover_letter",
      config.coverLetterProvider ?? "disabled",
      config.coverLetterModel,
      config,
    ),
    onboarding_conversation: entry(
      "onboarding_conversation",
      config.onboardingProvider ?? "disabled",
      config.onboardingModel,
      config,
    ),
  };
}

/**
 * Resolves the route that may be persisted for a job-analysis run. Candidate-data routes are not
 * reachable through this function.
 */
export function resolvePersistedJobAnalysisRoute(
  config: TaskRoutingConfig,
): TaskRoutingEntry & { provider: ProviderName } {
  const selected = resolveTaskRouting(config).extract_job_requirements;
  if (selected.provider === "disabled") {
    throw new Error("Job analysis AI is disabled by configuration.");
  }
  return selected as TaskRoutingEntry & { provider: ProviderName };
}

export function isCloudCandidateRoute(entry: TaskRoutingEntry): boolean {
  return (
    entry.dataClassification === "candidate_data" &&
    (entry.provider === "gemini" || entry.provider === "groq")
  );
}

export function isTaskProviderCombinationSupported(
  task: AiTask,
  provider: TaskProviderName,
): boolean {
  if (task === "extract_job_requirements") {
    return provider !== "disabled";
  }
  // Cloud candidate routes are staged behind consent and deployment approval. Worker
  // authorization remains the enforcement point for a particular user and purpose.
  return (
    provider === "disabled" || provider === "ollama" || provider === "gemini" || provider === "groq"
  );
}
