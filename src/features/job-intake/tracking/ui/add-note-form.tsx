"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { addNoteAction } from "../actions";
import type { NoteFormState } from "../form";
import { TRACKING_LIMITS } from "../validation";

export function AddNoteForm({ jobId }: { jobId: string }) {
  const [state, formAction, pending] = useActionState<NoteFormState, FormData>(addNoteAction, {
    status: "idle",
  });

  const formRef = useRef<HTMLFormElement>(null);

  // A successful add empties the field; a failed add keeps the text (see `defaultValue`).
  useEffect(() => {
    if (state.status === "success") formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <FormField
        id="note-body"
        label="Add a note"
        hint={`Up to ${TRACKING_LIMITS.noteBody} characters. Notes are private to you.`}
        error={state.status === "error" ? state.message : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            name="body"
            rows={3}
            maxLength={TRACKING_LIMITS.noteBody}
            defaultValue={state.status === "error" ? state.body : ""}
          />
        )}
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={pending}>
          {pending ? "Adding…" : "Add note"}
        </Button>
        <div aria-live="polite" className="min-h-5">
          {state.status === "success" && <Alert variant="success">{state.message}</Alert>}
        </div>
      </div>
    </form>
  );
}
