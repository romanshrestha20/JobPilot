"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { type AnalysisActionState, requestAnalysisAction } from "./actions";
import { EXTERNAL_ANALYSIS_CONFIRM_LABEL, EXTERNAL_ANALYSIS_NOTICE } from "./messages";

/**
 * One button that starts, re-runs or retries the analysis of a job. With an external provider
 * the user must tick the box on every request; the server checks it again (ADR 0011).
 */
export function RequestAnalysisForm({
  jobId,
  label,
  variant = "primary",
  external = false,
}: {
  jobId: string;
  label: string;
  variant?: "primary" | "secondary";
  /** The job text would go to Google: show the notice and require explicit approval. */
  external?: boolean;
}) {
  const [state, formAction, pending] = useActionState<AnalysisActionState, FormData>(
    requestAnalysisAction,
    { status: "idle" },
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="jobId" value={jobId} />
      {external ? (
        <div className="flex flex-col gap-2">
          <p className="text-body-sm text-muted-foreground">{EXTERNAL_ANALYSIS_NOTICE}</p>
          <Checkbox
            name="confirmExternal"
            value="yes"
            required
            label={EXTERNAL_ANALYSIS_CONFIRM_LABEL}
          />
        </div>
      ) : null}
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
