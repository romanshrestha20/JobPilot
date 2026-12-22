import "server-only";
import { getMyProfile, listMySkills } from "@/features/candidate-profile";
import {
  COMPONENT_LABELS,
  MIN_COVERAGE,
  NOT_ASSESSABLE_TEXT,
  createAnalysisRepository,
  createAnalysisService,
  scoreMatch,
} from "@/features/job-analysis";
import { createJobTextReader } from "@/features/job-intake/reader";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { createMatchService } from "./application/match-service";
import { explainMatch, suggestImprovements } from "./domain/explain-match";

// Composition root. The analysis service is bound to a queue that refuses to send, so the match
// path cannot enqueue work even by mistake; it only reads.
const analyses = createAnalysisService({
  repository: createAnalysisRepository(db),
  jobs: createJobTextReader(db),
  queue: {
    async enqueue() {
      throw new Error("The match path is read-only and cannot enqueue.");
    },
  },
  // Only reads are used here; requesting a run is impossible (the queue refuses).
  // Matching is read-only and cannot enqueue or call a provider. Keep this legacy value only for
  // the analysis service's type-level dependency; task routing is resolved by the analysis path.
  provider: env.LLM_PROVIDER,
});

const service = createMatchService({
  analyses,
  profiles: { getMyProfile, listMySkills },
  score: scoreMatch,
  explain: (breakdown) =>
    explainMatch(breakdown, {
      componentLabels: COMPONENT_LABELS,
      notAssessable: NOT_ASSESSABLE_TEXT,
      minCoverage: MIN_COVERAGE,
    }),
  suggest: suggestImprovements,
});

export const getMyMatch = service.getMyMatch;
export type { MatchResult } from "./application/match-service";
export { ESTIMATE_NOTE, MAX_SUGGESTIONS } from "./domain/explain-match";
export type {
  ExplanationSentence,
  ExplanationTexts,
  MatchExplanation,
  MatchSuggestion,
  MatchSuggestions,
} from "./domain/explain-match";
