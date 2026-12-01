"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/features/identity/server";
import { APPROVAL_REQUIRED_MESSAGE, quotaMessage } from "./messages";
import { getAnalysisService } from "./server";

export type AnalysisActionState = { status: "idle" } | { status: "error"; message: string };

/**
 * Starts (or retries) the analysis of one job. Server Actions are reachable by direct POST, so
 * authentication is checked here, the owner is always the session user, and the job id from the
 * form is untrusted: the service validates it and reads the job as that user, so a missing,
 * malformed and foreign id are all a plain 404. Only the job id and the approval to send the job
 * text to an external provider are read from the form; the service decides whether that approval
 * is needed, from the configuration (ADR 0011).
 */
export async function requestAnalysisAction(
  _previous: AnalysisActionState,
  formData: FormData,
): Promise<AnalysisActionState> {
  const user = await requireUser();
  const jobId = formData.get("jobId");
  // Only the exact value of the ticked box counts as approval; anything else is no approval.
  const confirmExternal = z.literal("yes").safeParse(formData.get("confirmExternal")).success;
  const result = await getAnalysisService().requestAnalysis(
    user,
    typeof jobId === "string" ? jobId : "",
    { confirmExternal },
  );

  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    if (result.reason === "quota_exceeded") {
      return { status: "error", message: quotaMessage(result.limit) };
    }
    if (result.reason === "approval_required") {
      return { status: "error", message: APPROVAL_REQUIRED_MESSAGE };
    }
    revalidatePath(`/jobs/${String(jobId)}`);
    return {
      status: "error",
      message: "The analysis could not be started. Try again in a moment.",
    };
  }
  revalidatePath(`/jobs/${result.analysis.jobId}`);
  return { status: "idle" };
}
