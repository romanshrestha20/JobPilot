"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { updateDatesAction } from "../actions";
import type { DatesFormState } from "../form";

/** The applied and follow-up dates of one job. Empty a field to clear the date. */
export function TrackingDatesForm({
  jobId,
  appliedOn,
  followUpOn,
}: {
  jobId: string;
  appliedOn: string | null;
  followUpOn: string | null;
}) {
  const [state, formAction, pending] = useActionState<DatesFormState, FormData>(updateDatesAction, {
    status: "idle",
  });
  const errors = state.status === "error" ? state.fieldErrors : {};
  const values = state.status === "error" ? state.values : null;

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <div className="grid gap-3 sm:grid-cols-2">
        {/* `key` re-syncs the controls when the server renders new saved dates (for example the
            applied date filled in by a status change). */}
        <FormField id="appliedOn" label="Applied on" error={errors.appliedOn}>
          {(control) => (
            <Input
              {...control}
              key={appliedOn ?? "none"}
              type="date"
              name="appliedOn"
              defaultValue={values?.appliedOn ?? appliedOn ?? ""}
            />
          )}
        </FormField>
        <FormField
          id="followUpOn"
          label="Follow up on"
          hint="Shown in the Follow-up due filter from this day."
          error={errors.followUpOn}
        >
          {(control) => (
            <Input
              {...control}
              key={followUpOn ?? "none"}
              type="date"
              name="followUpOn"
              defaultValue={values?.followUpOn ?? followUpOn ?? ""}
            />
          )}
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>
          {pending ? "Saving…" : "Save dates"}
        </Button>
        <div aria-live="polite" className="min-h-5">
          {state.status === "success" && <Alert variant="success">{state.message}</Alert>}
        </div>
      </div>
    </form>
  );
}
