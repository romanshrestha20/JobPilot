import { z } from "zod";
import {
  END_BEFORE_START,
  endsBeforeStart,
  type LinkedSkill,
  linkedSkillIds,
  optionalMonth,
  optionalText,
  requiredLine,
  requiredMonth,
} from "../entry-fields";

export const EXPERIENCE_KINDS = ["job", "internship", "volunteer"] as const;
export type ExperienceKind = (typeof EXPERIENCE_KINDS)[number];

export const EXPERIENCE_KIND_LABELS: Record<ExperienceKind, string> = {
  job: "Job",
  internship: "Internship",
  volunteer: "Volunteer role",
};

export const EXPERIENCE_LIMITS = {
  maxEntries: 30,
  titleMax: 120,
  organisationMax: 120,
  descriptionMax: 1000,
} as const;

/**
 * Editable experience fields. Strict on purpose: `id`, `userId`, timestamps and any other unknown
 * key are rejected, so ownership can never be set through client input. An edit replaces every
 * field. Months are `YYYY-MM`; a missing end month means the role is ongoing.
 */
export const experienceInputSchema = z
  .strictObject({
    kind: z.enum(EXPERIENCE_KINDS, "Choose a type from the list."),
    title: requiredLine(EXPERIENCE_LIMITS.titleMax, "Enter your role or job title."),
    organisation: requiredLine(EXPERIENCE_LIMITS.organisationMax, "Enter the organisation."),
    startMonth: requiredMonth,
    endMonth: optionalMonth,
    description: optionalText(EXPERIENCE_LIMITS.descriptionMax, { multiline: true }),
    skillIds: linkedSkillIds,
  })
  .refine((value) => !endsBeforeStart(value), END_BEFORE_START);

export type ExperienceInput = z.output<typeof experienceInputSchema>;

/** What callers receive. Deliberately omits `userId`. Months are `YYYY-MM`. */
export type CandidateExperienceDto = {
  id: string;
  kind: ExperienceKind;
  title: string;
  organisation: string;
  startMonth: string;
  endMonth: string | null;
  description: string | null;
  /** The candidate's own skills they used in this role. */
  skills: LinkedSkill[];
  updatedAt: Date;
};
