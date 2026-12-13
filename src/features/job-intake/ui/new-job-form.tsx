"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { type JobImportState, previewJobImportAction } from "../actions";
import { JOB_SOURCE_LABELS } from "../import/sources";
import { JOB_LIMITS } from "../validation";
import { JobForm } from "./job-form";

/**
 * The "Add a job" page body: an optional import from a pasted link (ADR 0018) above the usual
 * form. An import only fills the form; the user checks it and saves as usual.
 */
export function NewJobForm({
  categories,
  importEnabled,
}: {
  categories: string[];
  importEnabled: boolean;
}) {
  const [state, importAction, importing] = useActionState<JobImportState, FormData>(
    previewJobImportAction,
    { status: "idle" },
  );
  const ready = state.status === "ready" ? state : null;

  return (
    <div className="flex flex-col gap-6">
      {importEnabled ? (
        <form
          action={importAction}
          className="flex flex-col gap-3"
          aria-labelledby="import-heading"
        >
          <h2 id="import-heading" className="text-label text-foreground">
            Import from a job link (optional)
          </h2>
          <FormField
            id="import-link"
            label="Link to the job posting"
            hint="Greenhouse and Lever links only. JobPilot reads the posting through the job board's public API and does not open other websites."
            error={state.status === "error" ? state.message : undefined}
          >
            {(control) => (
              <Input
                {...control}
                name="link"
                type="url"
                inputMode="url"
                maxLength={JOB_LIMITS.sourceUrl}
                defaultValue={state.status === "error" ? state.link : ""}
                placeholder="https://boards.greenhouse.io/…"
              />
            )}
          </FormField>
          <div>
            <Button type="submit" variant="secondary" loading={importing}>
              {importing ? "Importing…" : "Fill the form from this link"}
            </Button>
          </div>
        </form>
      ) : null}
      {ready ? (
        <Alert variant="info" role="status">
          Filled from {JOB_SOURCE_LABELS[ready.source]}. Check every field against the original
          posting before saving
          {ready.values.company ? "" : "; enter the company, which this source does not provide"}.
        </Alert>
      ) : null}
      <JobForm
        key={ready?.key ?? "manual"}
        categories={categories}
        initialValues={ready?.values}
        importProvenance={ready?.provenance}
      />
    </div>
  );
}
