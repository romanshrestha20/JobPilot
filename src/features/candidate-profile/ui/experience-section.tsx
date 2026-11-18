"use client";

import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type LinkedSkill, formatMonthRange } from "../entry-fields";
import {
  addExperienceAction,
  deleteExperienceAction,
  updateExperienceAction,
} from "../experience/actions";
import { EMPTY_EXPERIENCE_FORM_VALUES, toExperienceFormValues } from "../experience/form";
import {
  type CandidateExperienceDto,
  EXPERIENCE_KINDS,
  EXPERIENCE_KIND_LABELS,
  EXPERIENCE_LIMITS,
} from "../experience/validation";
import {
  EntryHeading,
  EntrySection,
  type EntrySectionConfig,
  EntryText,
  type EntryFieldsProps,
} from "./entry-section";
import { MonthFields } from "./month-fields";
import { LinkedSkills, SkillPicker } from "./skill-picker";

function ExperienceFields({ idPrefix, values, errors, autoFocus, skills }: EntryFieldsProps) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField id={`${idPrefix}-kind`} label="Type" error={errors.kind}>
          {(control) => (
            <Select {...control} name="kind" defaultValue={values.kind}>
              {EXPERIENCE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {EXPERIENCE_KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField id={`${idPrefix}-title`} label="Role or title" error={errors.title}>
          {(control) => (
            <Input
              {...control}
              name="title"
              required
              maxLength={EXPERIENCE_LIMITS.titleMax}
              defaultValue={values.title}
              placeholder="Junior developer"
              autoFocus={autoFocus}
            />
          )}
        </FormField>
        <FormField id={`${idPrefix}-organisation`} label="Organisation" error={errors.organisation}>
          {(control) => (
            <Input
              {...control}
              name="organisation"
              required
              maxLength={EXPERIENCE_LIMITS.organisationMax}
              defaultValue={values.organisation}
            />
          )}
        </FormField>
      </div>
      <MonthFields
        idPrefix={idPrefix}
        values={values}
        errors={errors}
        startRequired
        endHint="Leave empty if you are still in this role."
      />
      <FormField
        id={`${idPrefix}-description`}
        label="What you did"
        hint="Optional. Your tasks and results in this role, in your own words."
        error={errors.description}
      >
        {(control) => (
          <Textarea
            {...control}
            name="description"
            rows={4}
            maxLength={EXPERIENCE_LIMITS.descriptionMax}
            defaultValue={values.description}
          />
        )}
      </FormField>
      <SkillPicker
        idPrefix={idPrefix}
        skills={skills}
        selected={values.skillIds}
        error={errors.skillIds}
      />
    </>
  );
}

function ExperienceView({ entry }: { entry: CandidateExperienceDto }) {
  const range = formatMonthRange(entry.startMonth, entry.endMonth);
  return (
    <>
      <EntryHeading
        title={`${entry.title}, ${entry.organisation}`}
        meta={[EXPERIENCE_KIND_LABELS[entry.kind], range].filter(Boolean).join(" · ")}
      />
      <EntryText text={entry.description} />
      <LinkedSkills skills={entry.skills} />
    </>
  );
}

const config: EntrySectionConfig<CandidateExperienceDto> = {
  id: "experience",
  title: "Experience",
  description:
    "A job, internship or volunteer role. For university or personal work, add a project instead.",
  addLabel: "Add experience",
  emptyText: "No experience yet.",
  maxEntries: EXPERIENCE_LIMITS.maxEntries,
  emptyValues: EMPTY_EXPERIENCE_FORM_VALUES,
  toValues: toExperienceFormValues,
  titleOf: (entry) => `${entry.title}, ${entry.organisation}`,
  Fields: ExperienceFields,
  View: ExperienceView,
  addAction: addExperienceAction,
  updateAction: updateExperienceAction,
  deleteAction: deleteExperienceAction,
};

export function ExperienceSection({
  entries,
  skills,
}: {
  entries: CandidateExperienceDto[];
  skills: LinkedSkill[];
}) {
  return <EntrySection entries={entries} config={config} skills={skills} />;
}
