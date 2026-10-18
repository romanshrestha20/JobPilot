import type { DraftRequirements, DraftSource } from "../domain/model-input";

/**
 * How this module reads the other modules' data. Every method takes the owner's user id and
 * answers null / empty for a job that is not theirs, exactly like a job that does not exist. The
 * concrete adapters are in `../sources.ts`.
 */
export interface DraftSources {
  /** Title and company of the job. Nothing else about the job is exposed. */
  jobHeader(userId: string, jobId: string): Promise<{ title: string; company: string } | null>;
  /** The newest completed analysis of the job, reduced to the fields drafts use. */
  requirements(
    userId: string,
    jobId: string,
  ): Promise<{ analysisId: string; requirements: DraftRequirements } | null>;
  /** The profile fields drafts may use (an explicit allowlist, see `candidate-profile/reader.ts`). */
  profile(userId: string): Promise<DraftSource["profile"]>;
}

/** The queue carries ids only: no profile data, no job text, no draft content. */
export interface DraftQueue {
  enqueue(payload: { draftId: string; userId: string }): Promise<void>;
}

export type ModelAvailability = { ok: true } | { ok: false; problem: string };
