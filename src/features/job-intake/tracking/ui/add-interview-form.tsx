"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { addInterviewAction } from "../actions";
import type { InterviewFormState } from "../form";
import {
  INTERVIEW_KINDS,
  INTERVIEW_KIND_LABELS,
  INTERVIEW_OUTCOMES,
  INTERVIEW_OUTCOME_LABELS,
  TRACKING_LIMITS,
} from "../validation";

/** Records one interview round: its date, kind, result so far and optional private notes. */
export function AddInterviewForm({ jobId }: { jobId: string }) {
  const [state, formAction, pending] = useActionState<InterviewFormState, FormData>(
    addInterviewAction,
    { status: "idle" },
  );
  const formRef = useRef<HTMLFormElement>(null);

  // A successful add empties the form; a failed add keeps what was typed.
  useEffect(() => {
    if (state.status === "success") formRef.current?.reset();
  }, [state]);

  const errors = state.status === "error" ? state.fieldErrors : {};
  const values = state.status === "error" ? state.values : null;
  // `key` remounts the controls after a failed add so they show the echoed values.
  const formKey = state.status === "error" ? JSON.stringify(state.values) : "idle";

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3" key={formKey}>
      <input type="hidden" name="jobId" value={jobId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField id="interview-date" label="Interview date" error={errors.scheduledOn}>
          {(control) => (
            <Input
              {...control}
              type="date"
              name="scheduledOn"
              required
              defaultValue={values?.scheduledOn ?? ""}
            />
          )}
        </FormField>
        <FormField id="interview-kind" label="Kind" error={errors.kind}>
          {(control) => (
            <Select {...control} name="kind" defaultValue={values?.kind || "screening"}>
              {INTERVIEW_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {INTERVIEW_KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField id="interview-outcome" label="Result" error={errors.outcome}>
          {(control) => (
            <Select {...control} name="outcome" defaultValue={values?.outcome || "pending"}>
              {INTERVIEW_OUTCOMES.map((outcome) => (
                <option key={outcome} value={outcome}>
                  {INTERVIEW_OUTCOME_LABELS[outcome]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>
      <FormField
        id="interview-notes"
        label="Interview notes (optional)"
        hint={`Up to ${TRACKING_LIMITS.interviewNotes} characters. Private to you.`}
        error={errors.notes}
      >
        {(control) => (
          <Textarea
            {...control}
            name="notes"
            rows={2}
            maxLength={TRACKING_LIMITS.interviewNotes}
            defaultValue={values?.notes ?? ""}
          />
        )}
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>
          {pending ? "Adding…" : "Add interview"}
        </Button>
        <div aria-live="polite" className="min-h-5">
          {state.status === "success" && <Alert variant="success">{state.message}</Alert>}
          {state.status === "error" && state.message ? (
            <Alert variant="destructive">{state.message}</Alert>
          ) : null}
        </div>
      </div>
    </form>
  );
}
