import { type EntryFormValues, emptyEntryValues } from "../entry-form";
import type { CandidateExperienceDto } from "./validation";

export const EXPERIENCE_FIELDS = [
  "kind",
  "title",
  "organisation",
  "startMonth",
  "endMonth",
  "description",
] as const;

export type ExperienceField = (typeof EXPERIENCE_FIELDS)[number];
export type ExperienceFormValues = EntryFormValues<ExperienceField>;

export const EMPTY_EXPERIENCE_FORM_VALUES: ExperienceFormValues = {
  ...emptyEntryValues(EXPERIENCE_FIELDS),
  kind: "job",
};

/** Form values for editing a stored entry. */
export function toExperienceFormValues(entry: CandidateExperienceDto): ExperienceFormValues {
  return {
    kind: entry.kind,
    title: entry.title,
    organisation: entry.organisation,
    startMonth: entry.startMonth,
    endMonth: entry.endMonth ?? "",
    description: entry.description ?? "",
  };
}
