"use client";

import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  addEducationAction,
  deleteEducationAction,
  updateEducationAction,
} from "../education/actions";
import { EMPTY_EDUCATION_FORM_VALUES, toEducationFormValues } from "../education/form";
import { type CandidateEducationDto, EDUCATION_LIMITS } from "../education/validation";
import { formatMonthRange } from "../entry-fields";
import {
  EntryHeading,
  EntrySection,
  type EntrySectionConfig,
  EntryText,
  type EntryFieldsProps,
} from "./entry-section";
import { MonthFields } from "./month-fields";

function EducationFields({ idPrefix, values, errors, autoFocus }: EntryFieldsProps) {
  return (
    <>
      <FormField
        id={`${idPrefix}-institution`}
        label="School or institution"
        error={errors.institution}
      >
        {(control) => (
          <Input
            {...control}
            name="institution"
            required
            maxLength={EDUCATION_LIMITS.institutionMax}
            defaultValue={values.institution}
            autoFocus={autoFocus}
          />
        )}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${idPrefix}-qualification`}
          label="Qualification"
          hint="Optional. For example BSc or vocational diploma."
          error={errors.qualification}
        >
          {(control) => (
            <Input
              {...control}
              name="qualification"
              maxLength={EDUCATION_LIMITS.qualificationMax}
              defaultValue={values.qualification}
            />
          )}
        </FormField>
        <FormField
          id={`${idPrefix}-field`}
          label="Field of study"
          hint="Optional."
          error={errors.fieldOfStudy}
        >
          {(control) => (
            <Input
              {...control}
              name="fieldOfStudy"
              maxLength={EDUCATION_LIMITS.fieldOfStudyMax}
              defaultValue={values.fieldOfStudy}
            />
          )}
        </FormField>
      </div>
      <MonthFields
        idPrefix={idPrefix}
        values={values}
        errors={errors}
        startRequired={false}
        endHint="Optional. Leave empty if you are still studying."
      />
      <FormField
        id={`${idPrefix}-description`}
        label="Details"
        hint="Optional. Thesis, focus courses or other details."
        error={errors.description}
      >
        {(control) => (
          <Textarea
            {...control}
            name="description"
            rows={3}
            maxLength={EDUCATION_LIMITS.descriptionMax}
            defaultValue={values.description}
          />
        )}
      </FormField>
    </>
  );
}

const titleOf = (entry: CandidateEducationDto) =>
  [entry.qualification, entry.fieldOfStudy].filter(Boolean).join(", ") || entry.institution;

function EducationView({ entry }: { entry: CandidateEducationDto }) {
  const heading = titleOf(entry);
  const meta = [
    heading === entry.institution ? null : entry.institution,
    formatMonthRange(entry.startMonth, entry.endMonth),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <EntryHeading title={heading} meta={meta || null} />
      <EntryText text={entry.description} />
    </>
  );
}

const config: EntrySectionConfig<CandidateEducationDto> = {
  id: "education",
  title: "Education",
  description: "Degrees, diplomas and other studies. Every field but the institution is optional.",
  addLabel: "Add education",
  emptyText: "No education yet.",
  maxEntries: EDUCATION_LIMITS.maxEntries,
  emptyValues: EMPTY_EDUCATION_FORM_VALUES,
  toValues: toEducationFormValues,
  titleOf,
  Fields: EducationFields,
  View: EducationView,
  addAction: addEducationAction,
  updateAction: updateEducationAction,
  deleteAction: deleteEducationAction,
};

export function EducationSection({ entries }: { entries: CandidateEducationDto[] }) {
  return <EntrySection entries={entries} config={config} />;
}
