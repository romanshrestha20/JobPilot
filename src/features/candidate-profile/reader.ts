import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createProfileRepository } from "./repository";
import { createSkillRepository } from "./skills/repository";

/** The only profile fields job drafts may use. Anything not listed here cannot reach a model. */
export type DraftProfile = {
  headline: string | null;
  summary: string | null;
  yearsOfExperience: number | null;
  languages: string[];
  skills: {
    name: string;
    level: string | null;
    yearsOfExperience: number | null;
    evidence: string | null;
  }[];
};

/**
 * Narrow public entry for job drafts, like `job-intake/reader.ts` for the worker. It reads one
 * owner's profile and skills and returns an explicit allowlist: no name, e-mail, ids, location
 * or work modes. Unlike `index.ts` it imports no UI or global database client, so the worker can
 * bind its own connection.
 */
export function createCandidateDraftReader(db: PostgresJsDatabase) {
  const profiles = createProfileRepository(db);
  const skills = createSkillRepository(db);
  return {
    async read(userId: string): Promise<DraftProfile> {
      const [profile, rows] = await Promise.all([
        profiles.findByUserId(userId),
        skills.listByUserId(userId),
      ]);
      return {
        headline: profile?.headline ?? null,
        summary: profile?.summary ?? null,
        yearsOfExperience: profile?.yearsOfExperience ?? null,
        languages: profile?.languages ?? [],
        skills: rows.map((row) => ({
          name: row.displayName,
          level: row.level,
          yearsOfExperience: row.yearsOfExperience,
          evidence: row.evidence,
        })),
      };
    },
  };
}
