import { z } from "zod";
import {
  END_BEFORE_START,
  endsBeforeStart,
  optionalMonth,
  optionalText,
  requiredLine,
} from "../entry-fields";

export const EDUCATION_LIMITS = {
  maxEntries: 10,
  institutionMax: 120,
  qualificationMax: 120,
  fieldOfStudyMax: 120,
  descriptionMax: 500,
} as const;

/**
 * Editable education fields. Strict on purpose: `id`, `userId`, timestamps and any other unknown
 * key are rejected. An edit replaces every field. Both months are optional; a start month without
 * an end month means the studies are ongoing.
 */
export const educationInputSchema = z
  .strictObject({
    institution: requiredLine(EDUCATION_LIMITS.institutionMax, "Enter the school or institution."),
    qualification: optionalText(EDUCATION_LIMITS.qualificationMax, { multiline: false }),
    fieldOfStudy: optionalText(EDUCATION_LIMITS.fieldOfStudyMax, { multiline: false }),
    startMonth: optionalMonth,
    endMonth: optionalMonth,
    description: optionalText(EDUCATION_LIMITS.descriptionMax, { multiline: true }),
  })
  .refine((value) => !endsBeforeStart(value), END_BEFORE_START);

export type EducationInput = z.output<typeof educationInputSchema>;

/** What callers receive. Deliberately omits `userId`. Months are `YYYY-MM`. */
export type CandidateEducationDto = {
  id: string;
  institution: string;
  qualification: string | null;
  fieldOfStudy: string | null;
  startMonth: string | null;
  endMonth: string | null;
  description: string | null;
  updatedAt: Date;
};
