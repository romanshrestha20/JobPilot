"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { updateInterviewOutcomeAction } from "../actions";
import type { OutcomeFormState } from "../form";
import { INTERVIEW_OUTCOMES, INTERVIEW_OUTCOME_LABELS, type InterviewOutcome } from "../validation";

/** Changes the result of one interview round. `label` names the round for screen readers. */
export function InterviewOutcomeForm({
  jobId,
  interviewId,
  outcome,
  label,
}: {
  jobId: string;
  interviewId: string;
  outcome: InterviewOutcome;
  label: string;
}) {
  const [state, formAction, pending] = useActionState<OutcomeFormState, FormData>(
    updateInterviewOutcomeAction,
    { status: "idle" },
  );

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="interviewId" value={interviewId} />
      <div className="flex flex-wrap items-end gap-2">
        <FormField
          id={`outcome-${interviewId}`}
          label={`Result of ${label}`}
          className="min-w-0 flex-1 sm:max-w-56"
        >
          {(control) => (
            // `key` re-syncs the control when the server renders a new saved result.
            <Select {...control} key={outcome} name="outcome" defaultValue={outcome}>
              {INTERVIEW_OUTCOMES.map((value) => (
                <option key={value} value={value}>
                  {INTERVIEW_OUTCOME_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          {pending ? "Saving…" : "Save result"}
          <span className="sr-only"> of {label}</span>
        </Button>
      </div>
      <div aria-live="polite" className="min-h-5">
        {state.status === "success" && <Alert variant="success">{state.message}</Alert>}
        {state.status === "error" && <Alert variant="destructive">{state.message}</Alert>}
      </div>
    </form>
  );
}
