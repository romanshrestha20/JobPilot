import { normalizeSkillName } from "@/features/job-analysis/domain/skill-dictionary";
import { findSkillKeysInText } from "@/features/job-analysis/domain/skill-scan";
import type { DraftSource } from "./domain/model-input";
import type { CoverOutput, CvOutput } from "./domain/output";

/** Strings that must never reach a model request, a queue payload or a log line. */
export const CANARY = {
  name: "CANARY-NAME-7f2a41",
  email: "canary-7f2a41@example.invalid",
  location: "CANARY-LOCATION-7f2a41",
  description: "CANARY-DESCRIPTION-7f2a41",
  userId: "user-canary-7f2a41",
} as const;

export const findSkillKeys = findSkillKeysInText;

const skill = (
  name: string,
  level: string | null,
  yearsOfExperience: number | null,
  evidence: string | null,
) => ({ name, key: normalizeSkillName(name).key, level, yearsOfExperience, evidence });

/** A job and profile with a requirement the candidate lacks (Kubernetes). */
export function makeSource(overrides: Partial<DraftSource> = {}): DraftSource {
  return {
    job: { title: "Senior Backend Engineer", company: "Acme Oy" },
    requirements: {
      requiredSkills: [
        { key: normalizeSkillName("TypeScript").key, name: "TypeScript" },
        { key: normalizeSkillName("PostgreSQL").key, name: "PostgreSQL" },
        { key: normalizeSkillName("Kubernetes").key, name: "Kubernetes" },
      ],
      preferredSkills: [{ key: normalizeSkillName("Docker").key, name: "Docker" }],
      minYearsExperience: 5,
      languages: [{ language: "English", required: true }],
      workMode: "remote",
    },
    profile: {
      headline: "Backend engineer",
      summary: "Backend engineer who builds reliable APIs and services.",
      yearsOfExperience: 6,
      languages: ["English", "Finnish"],
      skills: [
        skill("Docker", "intermediate", 2, null),
        skill("TypeScript", "advanced", 5, "Built REST APIs in TypeScript for a payments service."),
        skill(
          "PostgreSQL",
          "intermediate",
          3,
          "Designed PostgreSQL schemas and tuned slow queries.",
        ),
      ],
    },
    ...overrides,
  };
}

/** Ids for `makeSource()`: skills are ordered TypeScript, PostgreSQL (required), then Docker. */
export const IDS = {
  typescript: "skill:1",
  postgres: "skill:2",
  docker: "skill:3",
  typescriptEvidence: "evidence:1",
  postgresEvidence: "evidence:2",
} as const;

export const goodCv: CvOutput = {
  schemaVersion: 1,
  summary: {
    text: "Backend engineer with 6 years of experience building reliable APIs in TypeScript and PostgreSQL.",
    cites: ["headline", "years", IDS.typescript, IDS.postgres],
  },
  bullets: [
    {
      text: "Built REST APIs in TypeScript for a payments service.",
      cites: [IDS.typescriptEvidence],
    },
    {
      text: "Designed PostgreSQL schemas and tuned slow queries.",
      cites: [IDS.postgresEvidence],
    },
  ],
};

export const goodCover: CoverOutput = {
  schemaVersion: 1,
  paragraphs: [
    {
      text: "I am applying for the Senior Backend Engineer role at Acme Oy. I bring 6 years of experience as a backend engineer working with TypeScript and PostgreSQL.",
      cites: ["headline", "years", IDS.typescript, IDS.postgres],
    },
    {
      text: "At a payments service I built REST APIs in TypeScript, and I designed PostgreSQL schemas and tuned slow queries.",
      cites: [IDS.typescriptEvidence, IDS.postgresEvidence],
    },
  ],
};
