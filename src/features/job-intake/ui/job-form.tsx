"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createJobAction, updateJobAction } from "../actions";
import { EMPTY_JOB_FORM, type JobFormState, type JobFormValues } from "../form";
import { DATE_RANGE } from "../dates";
import { JOB_LIMITS } from "../validation";

export interface JobFormProps {
  /** Present when editing: the saved job's id and current values. Absent when adding a job. */
  job?: { id: string; values: JobFormValues };
  /** The owner's categories so far, offered as suggestions. */
  categories?: string[];
  /** Adding a job: values filled by an import, for the user to check before saving. */
  initialValues?: JobFormValues;
  /** Adding a job: the import's proof (ADR 0018), sent back on save. */
  importProvenance?: string;
}

const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

export function JobForm({ job, categories = [], initialValues, importProvenance }: JobFormProps) {
  const [state, formAction, pending] = useActionState<JobFormState, FormData>(
    job ? updateJobAction : createJobAction,
    { status: "idle", values: job?.values ?? initialValues ?? EMPTY_JOB_FORM },
  );
  const errors = state.status === "error" ? state.fieldErrors : {};
  const values = state.values;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {job ? <input type="hidden" name="id" value={job.id} /> : null}
      {!job && importProvenance ? (
        <input type="hidden" name="importProvenance" value={importProvenance} />
      ) : null}
      <FormField id="title" label="Job title" error={errors.title}>
        {(control) => (
          <Input
            {...control}
            name="title"
            required
            maxLength={JOB_LIMITS.title}
            defaultValue={values.title}
            placeholder="Senior backend engineer"
          />
        )}
      </FormField>

      <FormField id="company" label="Company" error={errors.company}>
        {(control) => (
          <Input
            {...control}
            name="company"
            required
            maxLength={JOB_LIMITS.company}
            defaultValue={values.company}
          />
        )}
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="location"
          label="Location (optional)"
          hint="A place, such as a city or Remote. Put web addresses in the link field."
          error={errors.location}
        >
          {(control) => (
            <Input
              {...control}
              name="location"
              maxLength={JOB_LIMITS.location}
              defaultValue={values.location}
              placeholder="Helsinki, hybrid"
            />
          )}
        </FormField>

        <FormField
          id="sourceUrl"
          label="Original posting link (optional)"
          hint="Saved as a link only. JobPilot does not open it."
          error={errors.sourceUrl}
        >
          {(control) => (
            <Input
              {...control}
              name="sourceUrl"
              type="url"
              inputMode="url"
              maxLength={JOB_LIMITS.sourceUrl}
              defaultValue={values.sourceUrl}
              placeholder="https://"
            />
          )}
        </FormField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="category"
          label="Category (optional)"
          hint="Your own grouping, such as Backend or Data."
          error={errors.category}
        >
          {(control) => (
            <>
              <Input
                {...control}
                name="category"
                maxLength={JOB_LIMITS.category}
                defaultValue={values.category}
                list={categories.length > 0 ? "job-categories" : undefined}
                autoComplete="off"
              />
              {categories.length > 0 ? (
                <datalist id="job-categories">
                  {categories.map((category) => (
                    <option key={category} value={category} />
                  ))}
                </datalist>
              ) : null}
            </>
          )}
        </FormField>

        <FormField
          id="deadlineOn"
          label="Application deadline (optional)"
          hint="The last day the employer accepts applications."
          error={errors.deadlineOn}
        >
          {(control) => (
            <Input
              {...control}
              name="deadlineOn"
              type="date"
              min={DATE_RANGE.min}
              max={DATE_RANGE.max}
              defaultValue={values.deadlineOn}
            />
          )}
        </FormField>
      </div>

      <FormField
        id="description"
        label="Job description"
        hint="Paste the full posting."
        error={errors.description}
      >
        {(control) => (
          <Textarea
            {...control}
            name="description"
            required
            rows={12}
            maxLength={JOB_LIMITS.description}
            defaultValue={values.description}
          />
        )}
      </FormField>

      <div aria-live="polite" className="min-h-5">
        {state.status === "error" && (
          <Alert variant="destructive">Please fix the highlighted fields.</Alert>
        )}
        {state.status === "duplicate" && (
          <Alert variant="warning">
            <div className="flex flex-col gap-2 wrap-anywhere">
              <p>
                {state.duplicates.length === 1
                  ? "You already saved a job that looks the same. It was not saved again."
                  : "You already saved jobs that look the same. It was not saved again."}
              </p>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {state.duplicates.map((duplicate) => (
                  <li key={duplicate.id}>
                    <Link href={`/jobs/${duplicate.id}`} className="underline underline-offset-4">
                      {duplicate.title} at {duplicate.company}
                    </Link>{" "}
                    ({duplicate.reason === "same_link" ? "same link" : "same title and company"},
                    saved {formatDay(duplicate.createdAt.toISOString().slice(0, 10))})
                  </li>
                ))}
              </ul>
              <p>Open it to update it instead, or save this one as a separate job.</p>
            </div>
          </Alert>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {state.status === "duplicate" ? (
          <Button type="submit" name="allowDuplicate" value="1" loading={pending}>
            {pending ? "Saving…" : "Save anyway"}
          </Button>
        ) : (
          <Button type="submit" loading={pending}>
            {pending ? "Saving…" : job ? "Save changes" : "Save job"}
          </Button>
        )}
        {job ? (
          <Link href={`/jobs/${job.id}`} className={buttonVariants({ variant: "secondary" })}>
            Cancel
          </Link>
        ) : null}
      </div>
    </form>
  );
}
