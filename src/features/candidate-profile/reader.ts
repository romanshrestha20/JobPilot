import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { fromStoredMonth } from "./entry-fields";
import { createExperienceRepository } from "./experience/repository";
import { createProjectRepository } from "./projects/repository";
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
  /** Roles the candidate held, with their own description and the skills they linked. */
  experience: {
    kind: string;
    title: string;
    organisation: string;
    startMonth: string;
    endMonth: string | null;
    description: string | null;
    skills: string[];
  }[];
  /**
   * Projects, with what the candidate says THEY did (`contribution`) and the skills they linked.
   * The project's description (what the project is) and its link are deliberately not read: a
   * description is not proof of the candidate's own work (ADR 0008).
   */
  projects: {
    name: string;
    startMonth: string | null;
    endMonth: string | null;
    contribution: string | null;
    skills: string[];
  }[];
};

/**
 * Narrow public entry for job drafts, like `job-intake/reader.ts` for the worker. It reads one
 * owner's profile, skills, experience and projects and returns an explicit allowlist: no name,
 * e-mail, ids, location, work modes, education, project descriptions or links. Unlike `index.ts` it imports no UI or global database client, so the worker can
 * bind its own connection.
 */
export function createCandidateDraftReader(db: PostgresJsDatabase) {
  const profiles = createProfileRepository(db);
  const skills = createSkillRepository(db);
  const experience = createExperienceRepository(db);
  const projects = createProjectRepository(db);
  return {
    async read(userId: string): Promise<DraftProfile> {
      const [profile, rows, roles, projectRows] = await Promise.all([
        profiles.findByUserId(userId),
        skills.listByUserId(userId),
        experience.listByUserId(userId),
        projects.listByUserId(userId),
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
        experience: roles.map((role) => ({
          kind: role.kind,
          title: role.title,
          organisation: role.organisation,
          startMonth: role.startMonth.slice(0, 7),
          endMonth: fromStoredMonth(role.endMonth),
          description: role.description,
          skills: role.skills.map((skill) => skill.name),
        })),
        projects: projectRows.map((project) => ({
          name: project.name,
          startMonth: fromStoredMonth(project.startMonth),
          endMonth: fromStoredMonth(project.endMonth),
          contribution: project.contribution,
          skills: project.skills.map((skill) => skill.name),
        })),
      };
    },
  };
}
