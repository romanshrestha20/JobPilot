import { type DraftSource, buildModelInput, hashModelInput } from "../domain/model-input";
import type { DraftSources } from "./ports";

export type LoadedSource =
  | { ok: true; source: DraftSource; analysisId: string }
  | { ok: false; missing: "job" | "analysis" };

/** Reads everything a draft is written from, as one owner. The only place these reads happen. */
export async function loadSource(
  sources: DraftSources,
  userId: string,
  jobId: string,
): Promise<LoadedSource> {
  const job = await sources.jobHeader(userId, jobId);
  if (!job) return { ok: false, missing: "job" };
  const analysis = await sources.requirements(userId, jobId);
  if (!analysis) return { ok: false, missing: "analysis" };
  const profile = await sources.profile(userId);
  return {
    ok: true,
    source: { job, requirements: analysis.requirements, profile },
    analysisId: analysis.analysisId,
  };
}

/** The freshness fingerprint of a source: what the model would be given right now. */
export function fingerprint(source: DraftSource): string {
  return hashModelInput(buildModelInput(source));
}
