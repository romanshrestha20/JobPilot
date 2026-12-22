import { describe, expect, it } from "vitest";
import {
  AI_ROUTING_POLICY_VERSION,
  dataClassificationForTask,
  isCloudCandidateRoute,
  isTaskProviderCombinationSupported,
  resolvePersistedJobAnalysisRoute,
  resolveTaskRouting,
} from "./task-routing";
import { sameProviderSnapshot, snapshotForTask } from "./provider-snapshot";

const base = {
  legacyProvider: "gemini" as const,
  legacyModel: "gemini-default",
  geminiModel: "gemini-default",
  groqModel: "groq-default",
  ollamaModel: "ollama-default",
};

describe("task-specific AI routing", () => {
  it("keeps legacy job analysis compatible and disables candidate tasks", () => {
    const routing = resolveTaskRouting(base);
    expect(routing.extract_job_requirements).toMatchObject({
      provider: "gemini",
      model: "gemini-default",
      dataClassification: "public_job",
      policyVersion: AI_ROUTING_POLICY_VERSION,
    });
    for (const task of [
      "extract_cv_profile",
      "draft_cv_tailoring",
      "draft_cover_letter",
      "onboarding_conversation",
    ] as const) {
      expect(routing[task]).toMatchObject({
        provider: "disabled",
        model: null,
        dataClassification: "candidate_data",
      });
      expect(isCloudCandidateRoute(routing[task])).toBe(false);
    }
  });

  it("allows explicit Groq job-analysis routing after the snapshot contract is active", () => {
    const route = resolveTaskRouting({
      ...base,
      jobAnalysisProvider: "groq",
      jobAnalysisModel: "groq-selected",
    }).extract_job_requirements;
    expect(route).toMatchObject({ provider: "groq", model: "groq-selected" });
    expect(
      resolvePersistedJobAnalysisRoute({ ...base, jobAnalysisProvider: "groq" }),
    ).toMatchObject({ provider: "groq", model: "groq-default" });
  });

  it("supports independent model selection and rejects unsupported combinations", () => {
    const routing = resolveTaskRouting({
      ...base,
      jobAnalysisProvider: "gemini",
      jobAnalysisModel: "job-model",
      cvExtractionProvider: "groq",
      cvExtractionModel: "candidate-model",
    });
    expect(routing.extract_job_requirements.model).toBe("job-model");
    expect(routing.extract_cv_profile.model).toBe("candidate-model");
    expect(dataClassificationForTask("extract_job_requirements")).toBe("public_job");
    expect(dataClassificationForTask("extract_cv_profile")).toBe("candidate_data");
    expect(isTaskProviderCombinationSupported("extract_job_requirements", "groq")).toBe(true);
    expect(isTaskProviderCombinationSupported("extract_cv_profile", "groq")).toBe(true);
  });
});

describe("provider snapshots", () => {
  it("captures task, provider, model, classification and policy immutably", () => {
    const snapshot = snapshotForTask(
      resolveTaskRouting({ ...base, jobAnalysisProvider: "groq" }).extract_job_requirements,
    );
    expect(snapshot).toEqual({
      task: "extract_job_requirements",
      provider: "groq",
      model: "groq-default",
      dataClassification: "public_job",
      policyVersion: AI_ROUTING_POLICY_VERSION,
    });
    expect(sameProviderSnapshot(snapshot, { ...snapshot })).toBe(true);
    expect(sameProviderSnapshot(snapshot, { ...snapshot, model: "other-model" })).toBe(false);
  });
});
