import type { CandidateEducationDto } from "./education/validation";
import type { CandidateExperienceDto } from "./experience/validation";
import type { CandidateProjectDto } from "./projects/validation";
import type { CandidateSkillDto } from "./skills/validation";
import type { CandidateProfileDto } from "./validation";

/** The page section that completes an item; also the element id the checklist links to. */
export type ProfileSection = "about" | "experience" | "projects" | "skills";

export type ChecklistItem = {
  key: string;
  label: string;
  done: boolean;
  section: ProfileSection;
};

export type ProfileCompleteness = { items: ChecklistItem[]; done: number; total: number };

/**
 * The profile checklist (ADR 0008). Computed on read and never stored. It names what is missing;
 * it is not a score and does not feed matching or drafts.
 */
export function profileCompleteness(profile: {
  profile: CandidateProfileDto | null;
  skills: readonly CandidateSkillDto[];
  experience: readonly CandidateExperienceDto[];
  projects: readonly CandidateProjectDto[];
  education: readonly CandidateEducationDto[];
}): ProfileCompleteness {
  const { skills, experience, projects, education } = profile;
  const about = profile.profile;
  const described =
    skills.some((skill) => skill.evidence !== null) ||
    experience.some((entry) => entry.description !== null) ||
    projects.some((entry) => entry.contribution !== null || entry.description !== null) ||
    education.some((entry) => entry.description !== null);

  const items: ChecklistItem[] = [
    { key: "headline", label: "A headline", done: !!about?.headline, section: "about" },
    { key: "summary", label: "A summary", done: !!about?.summary, section: "about" },
    {
      key: "experience",
      label: "At least one experience entry or project",
      done: experience.length > 0 || projects.length > 0,
      section: "experience",
    },
    { key: "skills", label: "At least one skill", done: skills.length > 0, section: "skills" },
    {
      key: "described",
      label: "What you did, described in a skill, role or project",
      done: described,
      section: "experience",
    },
    {
      key: "languages",
      label: "The languages you speak",
      done: (about?.languages.length ?? 0) > 0,
      section: "about",
    },
    {
      key: "workModes",
      label: "Your preferred work modes",
      done: (about?.workModes.length ?? 0) > 0,
      section: "about",
    },
  ];
  return { items, done: items.filter((item) => item.done).length, total: items.length };
}
