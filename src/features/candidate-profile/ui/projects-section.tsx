"use client";

import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { linkClass } from "@/components/ui/link";
import { Textarea } from "@/components/ui/textarea";
import { type LinkedSkill, formatMonthRange } from "../entry-fields";
import { addProjectAction, deleteProjectAction, updateProjectAction } from "../projects/actions";
import { EMPTY_PROJECT_FORM_VALUES, toProjectFormValues } from "../projects/form";
import { type CandidateProjectDto, PROJECT_LIMITS } from "../projects/validation";
import {
  EntryHeading,
  EntrySection,
  type EntrySectionConfig,
  EntryText,
  type EntryFieldsProps,
} from "./entry-section";
import { MonthFields } from "./month-fields";
import { LinkedSkills, SkillPicker } from "./skill-picker";

function ProjectFields({ idPrefix, values, errors, autoFocus, skills }: EntryFieldsProps) {
  return (
    <>
      <FormField id={`${idPrefix}-name`} label="Project name" error={errors.name}>
        {(control) => (
          <Input
            {...control}
            name="name"
            required
            maxLength={PROJECT_LIMITS.nameMax}
            defaultValue={values.name}
            autoFocus={autoFocus}
          />
        )}
      </FormField>
      <FormField
        id={`${idPrefix}-contribution`}
        label="Your contribution"
        hint="Optional. What you yourself built or did, apart from the rest of the team."
        error={errors.contribution}
      >
        {(control) => (
          <Textarea
            {...control}
            name="contribution"
            rows={3}
            maxLength={PROJECT_LIMITS.contributionMax}
            defaultValue={values.contribution}
          />
        )}
      </FormField>
      <FormField
        id={`${idPrefix}-description`}
        label="About the project"
        hint="Optional. What the project is and who it is for."
        error={errors.description}
      >
        {(control) => (
          <Textarea
            {...control}
            name="description"
            rows={3}
            maxLength={PROJECT_LIMITS.descriptionMax}
            defaultValue={values.description}
          />
        )}
      </FormField>
      <FormField
        id={`${idPrefix}-url`}
        label="Link"
        hint="Optional. A full link, for example https://github.com/you/project."
        error={errors.url}
      >
        {(control) => (
          <Input
            {...control}
            name="url"
            type="url"
            inputMode="url"
            maxLength={PROJECT_LIMITS.urlMax}
            defaultValue={values.url}
          />
        )}
      </FormField>
      <MonthFields
        idPrefix={idPrefix}
        values={values}
        errors={errors}
        startRequired={false}
        endHint="Optional. Leave empty if the project is ongoing."
      />
      <SkillPicker
        idPrefix={idPrefix}
        skills={skills}
        selected={values.skillIds}
        error={errors.skillIds}
      />
    </>
  );
}

function ProjectView({ entry }: { entry: CandidateProjectDto }) {
  return (
    <>
      <EntryHeading title={entry.name} meta={formatMonthRange(entry.startMonth, entry.endMonth)} />
      <EntryText label="Your contribution" text={entry.contribution} />
      <EntryText text={entry.description} />
      <LinkedSkills skills={entry.skills} />
      {entry.url && (
        <p className="text-body-sm wrap-anywhere">
          {/* Shown as a link for the owner only; the server never fetches it. */}
          <a
            href={entry.url}
            rel="noopener noreferrer nofollow"
            target="_blank"
            className={linkClass}
          >
            {entry.url}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
    </>
  );
}

const config: EntrySectionConfig<CandidateProjectDto> = {
  id: "projects",
  title: "Projects",
  description:
    "University, personal or open-source work. Your contribution is kept apart from what the project is.",
  addLabel: "Add project",
  emptyText: "No projects yet.",
  maxEntries: PROJECT_LIMITS.maxEntries,
  emptyValues: EMPTY_PROJECT_FORM_VALUES,
  toValues: toProjectFormValues,
  titleOf: (entry) => entry.name,
  Fields: ProjectFields,
  View: ProjectView,
  addAction: addProjectAction,
  updateAction: updateProjectAction,
  deleteAction: deleteProjectAction,
};

export function ProjectsSection({
  entries,
  skills,
}: {
  entries: CandidateProjectDto[];
  skills: LinkedSkill[];
}) {
  return <EntrySection entries={entries} config={config} skills={skills} />;
}
