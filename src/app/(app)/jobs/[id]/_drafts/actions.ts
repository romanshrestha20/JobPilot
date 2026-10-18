"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { requireUser } from "@/features/identity/server";
import { FAILURE_MESSAGES, modelProblemMessage, quotaMessage } from "./messages";
import { getDraftService } from "./server";

export type DraftActionState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/**
 * Starts one draft. Generation happens only because the user pressed this button: nothing else
 * calls it. Server Actions are reachable by direct POST, so authentication is checked here, the
 * owner is always the session user, and the ids from the form are untrusted: the service
 * validates them and reads the job as that user, so a missing, malformed and foreign id are all
 * a plain 404. Only `jobId` and `kind` are read from the form.
 */
export async function requestDraftAction(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const user = await requireUser();
  const jobId = text(formData, "jobId");
  const result = await getDraftService().requestDraft(user, jobId, text(formData, "kind"));

  if (!result.ok) {
    switch (result.reason) {
      case "not_found":
        notFound();
      // falls through: notFound() throws
      case "local_model_required":
        return { status: "error", message: modelProblemMessage("not_loopback") };
      case "needs_analysis":
        return { status: "error", message: FAILURE_MESSAGES.needs_analysis };
      case "insufficient_profile":
        return { status: "error", message: FAILURE_MESSAGES.insufficient_profile };
      case "quota_exceeded":
        return { status: "error", message: quotaMessage(result.limit) };
      case "enqueue_failed":
        revalidatePath(`/jobs/${jobId}`);
        return { status: "error", message: FAILURE_MESSAGES.enqueue_failed };
    }
  }
  revalidatePath(`/jobs/${result.draft.jobId}`);
  return { status: "idle" };
}

/** Saves the user's edit of a completed draft. Owner-scoped like every other write. */
export async function saveDraftEditAction(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const user = await requireUser();
  const result = await getDraftService().saveEdit(
    user,
    text(formData, "draftId"),
    text(formData, "text"),
  );
  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    return { status: "error", message: result.message };
  }
  revalidatePath(`/jobs/${result.draft.jobId}`);
  return { status: "success", message: "Your edit was saved." };
}

/** Removes the user's edit, so the generated text is shown again. */
export async function resetDraftEditAction(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const user = await requireUser();
  const result = await getDraftService().resetEdit(user, text(formData, "draftId"));
  if (!result.ok) notFound();
  revalidatePath(`/jobs/${result.draft.jobId}`);
  return { status: "success", message: "Back to the generated draft." };
}
