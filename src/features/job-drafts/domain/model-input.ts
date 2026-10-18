import { createHash } from "node:crypto";

/**
 * What a draft is written from, and the ONLY things that may reach the model. Everything is
 * listed field by field: a new profile or job field is invisible to the model until it is added
 * here on purpose. Deliberately absent: name, e-mail, account ids, location, work modes, the job
 * description, the job link, notes and dates.
 */

export type DraftRequirements = {
  requiredSkills: { key: string; name: string }[];
  preferredSkills: { key: string; name: string }[];
  minYearsExperience: number | null;
  languages: { language: string; required: boolean }[];
  workMode: "remote" | "hybrid" | "onsite" | null;
};

export type DraftProfileSkill = {
  name: string;
  /** Canonical skill key (dictionary key, or the normalized name when unmapped). */
  key: string;
  level: string | null;
  yearsOfExperience: number | null;
  evidence: string | null;
};

export type DraftSource = {
  job: { title: string; company: string };
  requirements: DraftRequirements;
  profile: {
    headline: string | null;
    summary: string | null;
    yearsOfExperience: number | null;
    languages: string[];
    skills: DraftProfileSkill[];
  };
};

/** One citable statement about the candidate. The model refers to it by `id`. */
export type Fact = { id: string; text: string };

export type ModelInput = {
  job: {
    title: string;
    company: string;
    requiredSkills: string[];
    preferredSkills: string[];
    minYearsExperience: number | null;
    languages: string[];
    workMode: "remote" | "hybrid" | "onsite" | null;
  };
  facts: Fact[];
};

/** Skills offered to the model; the rest stay out of the prompt (and so out of the draft). */
export const MAX_SKILLS_SENT = 25;

/**
 * Skills in the order the CV lists them: those the job requires, then those it prefers, then
 * the rest, each group in the order the profile has them. Computed in code, not by the model.
 */
export function orderSkills<T extends { key: string }>(
  skills: readonly T[],
  requirements: Pick<DraftRequirements, "requiredSkills" | "preferredSkills">,
): T[] {
  const required = new Set(requirements.requiredSkills.map((skill) => skill.key));
  const preferred = new Set(requirements.preferredSkills.map((skill) => skill.key));
  const rank = (skill: T) => (required.has(skill.key) ? 0 : preferred.has(skill.key) ? 1 : 2);
  return skills
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) => rank(a.skill) - rank(b.skill) || a.index - b.index)
    .map(({ skill }) => skill);
}

const clean = (value: string) => value.replace(/\s+/gu, " ").trim();

/** Builds the model input from a source, and nothing else. Pure and deterministic. */
export function buildModelInput(source: DraftSource): ModelInput {
  const { job, requirements, profile } = source;
  const facts: Fact[] = [];
  if (profile.headline) facts.push({ id: "headline", text: clean(profile.headline) });
  if (profile.summary) facts.push({ id: "summary", text: clean(profile.summary) });
  if (profile.yearsOfExperience !== null) {
    facts.push({
      id: "years",
      text: `${profile.yearsOfExperience} years of professional experience`,
    });
  }
  profile.languages.forEach((language, index) => {
    facts.push({ id: `language:${index + 1}`, text: clean(language) });
  });
  orderSkills(profile.skills, requirements)
    .slice(0, MAX_SKILLS_SENT)
    .forEach((skill, index) => {
      const n = index + 1;
      const parts = [clean(skill.name)];
      if (skill.level) parts.push(`level: ${skill.level}`);
      if (skill.yearsOfExperience !== null) parts.push(`${skill.yearsOfExperience} years`);
      facts.push({ id: `skill:${n}`, text: parts.join(", ") });
      if (skill.evidence) facts.push({ id: `evidence:${n}`, text: clean(skill.evidence) });
    });

  return {
    job: {
      title: clean(job.title),
      company: clean(job.company),
      requiredSkills: requirements.requiredSkills.map((skill) => skill.name),
      preferredSkills: requirements.preferredSkills.map((skill) => skill.name),
      minYearsExperience: requirements.minYearsExperience,
      languages: requirements.languages.map((entry) => entry.language),
      workMode: requirements.workMode,
    },
    facts,
  };
}

/** The skills that were offered to the model, with the ids their facts have in the input. */
export function sentSkills(source: DraftSource) {
  return orderSkills(source.profile.skills, source.requirements)
    .slice(0, MAX_SKILLS_SENT)
    .map((skill, index) => ({
      ...skill,
      id: `skill:${index + 1}`,
      evidenceId: `evidence:${index + 1}`,
    }));
}

/**
 * Freshness fingerprint: a SHA-256 of exactly what the model is given. A change to anything the
 * draft was not written from (location, notes, dates, the description text) leaves it alone.
 */
export function hashModelInput(input: ModelInput): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

/** True when the profile gives a draft something to be written from. */
export function hasUsableProfile(profile: DraftSource["profile"]): boolean {
  return Boolean(profile.headline || profile.summary || profile.skills.length > 0);
}
