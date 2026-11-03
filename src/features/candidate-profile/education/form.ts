import { type EntryFormValues, emptyEntryValues } from "../entry-form";
import type { CandidateEducationDto } from "./validation";

export const EDUCATION_FIELDS = [
  "institution",
  "qualification",
  "fieldOfStudy",
  "startMonth",
  "endMonth",
  "description",
] as const;

export type EducationField = (typeof EDUCATION_FIELDS)[number];
export type EducationFormValues = EntryFormValues<EducationField>;

export const EMPTY_EDUCATION_FORM_VALUES: EducationFormValues = emptyEntryValues(EDUCATION_FIELDS);

/** Form values for editing a stored entry. */
export function toEducationFormValues(entry: CandidateEducationDto): EducationFormValues {
  return {
    institution: entry.institution,
    qualification: entry.qualification ?? "",
    fieldOfStudy: entry.fieldOfStudy ?? "",
    startMonth: entry.startMonth ?? "",
    endMonth: entry.endMonth ?? "",
    description: entry.description ?? "",
  };
}
