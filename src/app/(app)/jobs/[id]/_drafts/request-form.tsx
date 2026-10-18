"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { type DraftActionState, requestDraftAction } from "./actions";

/** The button that starts one draft. Pressing it is the user's explicit request to generate. */
export function RequestDraftForm({
  jobId,
  kind,
  label,
  variant = "primary",
}: {
  jobId: string;
  kind: "cv_tailoring" | "cover_letter";
  label: string;
  variant?: "primary" | "secondary";
}) {
  const [state, formAction, pending] = useActionState<DraftActionState, FormData>(
    requestDraftAction,
    { status: "idle" },
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="kind" value={kind} />
      <div>
        <Button type="submit" variant={variant} loading={pending}>
          {pending ? "Starting…" : label}
        </Button>
      </div>
      <div aria-live="polite">
        {state.status === "error" && <Alert variant="destructive">{state.message}</Alert>}
      </div>
    </form>
  );
}
