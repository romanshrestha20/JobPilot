import { type EntryFormValues, emptyEntryValues } from "../entry-form";
import type { CandidateProjectDto } from "./validation";

export const PROJECT_FIELDS = [
  "name",
  "contribution",
  "description",
  "url",
  "startMonth",
  "endMonth",
] as const;

export type ProjectField = (typeof PROJECT_FIELDS)[number];
export type ProjectFormValues = EntryFormValues<ProjectField>;

export const EMPTY_PROJECT_FORM_VALUES: ProjectFormValues = emptyEntryValues(PROJECT_FIELDS);

/** Form values for editing a stored entry. */
export function toProjectFormValues(entry: CandidateProjectDto): ProjectFormValues {
  return {
    name: entry.name,
    contribution: entry.contribution ?? "",
    description: entry.description ?? "",
    url: entry.url ?? "",
    startMonth: entry.startMonth ?? "",
    endMonth: entry.endMonth ?? "",
  };
}
