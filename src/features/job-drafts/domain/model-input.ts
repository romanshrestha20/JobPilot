import { createHash } from "node:crypto";

/**
 * What a draft is written from, and the ONLY things that may reach the model. Everything is
 * listed field by field: a new profile or job field is invisible to the model until it is added
 * here on purpose. Deliberately absent: name, e-mail, account ids, location, work modes, education,
 * a project's description and link, the job description, the job link, notes and dates.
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

/** A role the candidate held (ADR 0008 phase 1b). Months are `YYYY-MM`. */
export type DraftRole = {
  kind: string;
  title: string;
  organisation: string;
  startMonth: string;
  endMonth: string | null;
  /** What the candidate did there, in their own words. */
  description: string | null;
  /** Names of the candidate's skills they linked to this role. */
  skills: string[];
};

/** A project. Only the candidate's own contribution is sent, never what the project is. */
export type DraftProject = {
  name: string;
  startMonth: string | null;
  endMonth: string | null;
  contribution: string | null;
  skills: string[];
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
    /** Optional so sources written before phase 1b (the pinned evaluation cases) stay as they were. */
    experience?: DraftRole[];
    projects?: DraftProject[];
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
/** Roles and projects offered, most recent first (the profile's order); keeps the prompt in budget. */
export const MAX_ROLES_SENT = 5;
export const MAX_PROJECTS_SENT = 5;

const clean = (value: string) => value.replace(/\s+/gu, " ").trim();

const KIND_LABELS: Record<string, string> = {
  job: "Job",
  internship: "Internship",
  volunteer: "Volunteer role",
};
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const month = (value: string) => `${MONTHS[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}`;

/** "from May 2024 to present", "from May 2024 to August 2024", "until June 2023", or "". */
function period(startMonth: string | null, endMonth: string | null): string {
  if (startMonth === null) return endMonth === null ? "" : `until ${month(endMonth)}`;
  return `from ${month(startMonth)} to ${endMonth === null ? "present" : month(endMonth)}`;
}

/** The statement of a role or project; linked skills are the candidate's own claim of use. */
function entryText(head: string, when: string, skills: string[]): string {
  const used = skills.length > 0 ? `. Skills used: ${skills.map(clean).join(", ")}` : "";
  return `${head}${when ? `, ${when}` : ""}${used}`;
}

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
  // Work facts. `role:N` and `project:N` state the entry; `evidence:role:N` and
  // `evidence:project:N` are what the candidate says they did there. They start with `evidence:`,
  // so every rule about evidence (a CV bullet must cite one) applies to them unchanged.
  (profile.experience ?? []).slice(0, MAX_ROLES_SENT).forEach((role, index) => {
    const n = index + 1;
    const kind = KIND_LABELS[role.kind] ?? "Role";
    facts.push({
      id: `role:${n}`,
      text: entryText(
        `${kind}: ${clean(role.title)} at ${clean(role.organisation)}`,
        period(role.startMonth, role.endMonth),
        role.skills,
      ),
    });
    if (role.description) {
      facts.push({ id: `evidence:role:${n}`, text: clean(role.description) });
    }
  });
  (profile.projects ?? []).slice(0, MAX_PROJECTS_SENT).forEach((project, index) => {
    const n = index + 1;
    facts.push({
      id: `project:${n}`,
      text: entryText(
        `Project: ${clean(project.name)}`,
        period(project.startMonth, project.endMonth),
        project.skills,
      ),
    });
    if (project.contribution) {
      facts.push({ id: `evidence:project:${n}`, text: clean(project.contribution) });
    }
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
  return Boolean(
    profile.headline ||
    profile.summary ||
    profile.skills.length > 0 ||
    (profile.experience?.length ?? 0) > 0 ||
    (profile.projects?.length ?? 0) > 0,
  );
}
