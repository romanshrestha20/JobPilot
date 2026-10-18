import "server-only";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createCandidateDraftReader } from "@/features/candidate-profile/reader";
import {
  createAnalysisRepository,
  findSkillKeysInText,
  groundedRequirementsSchema,
  normalizeSkillName,
} from "@/features/job-analysis";
import { createJobTextReader } from "@/features/job-intake/reader";
import type { DraftSources } from "./application/ports";

/**
 * The one file in this module that reads other modules, through their public entries. It binds a
 * database connection (the caller's: the web process or the worker) to the three reads a draft
 * needs, each scoped to the owner:
 *
 * - the job's title and company (`job-intake/reader.ts`, which exposes nothing else here);
 * - the newest completed analysis, parsed with its strict schema and reduced to skill names and
 *   keys, minimum years, languages and work mode (`job-analysis`);
 * - the profile fields on the allowlist in `candidate-profile/reader.ts`, each skill given the
 *   canonical key the dictionary assigns to its name.
 */
export function createDraftSources(db: PostgresJsDatabase): DraftSources {
  const jobs = createJobTextReader(db);
  const analyses = createAnalysisRepository(db);
  const profiles = createCandidateDraftReader(db);

  return {
    jobHeader: (userId, jobId) => jobs.findJobHeader(userId, jobId),

    async requirements(userId, jobId) {
      const { latestCompleted } = await analyses.latestForJob(userId, jobId);
      if (!latestCompleted) return null;
      const parsed = groundedRequirementsSchema.safeParse(latestCompleted.requirements);
      if (!parsed.success) return null;
      const r = parsed.data;
      return {
        analysisId: latestCompleted.id,
        requirements: {
          requiredSkills: r.requiredSkills.map(({ key, name }) => ({ key, name })),
          preferredSkills: r.preferredSkills.map(({ key, name }) => ({ key, name })),
          minYearsExperience: r.minYearsExperience,
          languages: r.languages,
          workMode: r.workMode,
        },
      };
    },

    async profile(userId) {
      const profile = await profiles.read(userId);
      return {
        ...profile,
        skills: profile.skills.map((skill) => ({
          ...skill,
          key: normalizeSkillName(skill.name).key,
        })),
      };
    },
  };
}

/** Dictionary skills named in a text; used to check generated text against the candidate's skills. */
export const findSkillKeys = findSkillKeysInText;
