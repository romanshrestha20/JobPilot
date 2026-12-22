"use server";

import { revalidatePath } from "next/cache";
import { applySharedProfileSuggestions, getMyProfileRevision } from "@/features/candidate-profile";
import {
  deleteMyCv,
  getMyCvSuggestions,
  markMyCvReviewed,
  settleMyCvApply,
} from "@/features/cv-import";
import { requireUser } from "@/features/identity/server";
import { countAccepted, readAcceptedItems } from "./review-input";

export type ReviewState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "done"; added: number; problems: string[] };

export type DocumentActionState = { status: "idle" } | { status: "error"; message: string };

const idOf = (form: FormData) => {
  const value = form.get("documentId");
  return typeof value === "string" ? value : "";
};

/**
 * Applies the ticked suggestions (ADR 0017, decision 13). Each one goes through the same
 * candidate-profile use case and validation as typing it on the profile page; this action never
 * writes profile data itself. Items that fail validation are reported, the rest are kept.
 *
 * The review is claimed before the first profile write, atomically, so a double submit or a resend
 * after a dropped connection is refused instead of adding the same entries twice. If nothing could
 * be added, the claim is released and the user can correct the values and try again.
 */
export async function applyCvSuggestionsAction(
  _previous: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const user = await requireUser();
  const id = idOf(form);
  const review = await getMyCvSuggestions(user, id);
  if (!review)
    return { status: "error", message: "These suggestions are no longer waiting for review." };
  const items = readAcceptedItems(form, review.proposal);
  if (countAccepted(items) === 0) {
    return { status: "error", message: "Tick at least one suggestion, or choose “Dismiss all”." };
  }
  if (!(await markMyCvReviewed(user, id, "applied"))) {
    return { status: "error", message: "These suggestions are no longer waiting for review." };
  }

  const baseRevision = await getMyProfileRevision(user.id);
  const provenance = { sourceId: id, evidence: `Reviewed CV document ${id}` };
  const suggestions = [
    ...Object.entries(items.profile).map(([field, value]) => ({
      source: "cv" as const,
      idempotencyKey: `cv:${id}:profile:${field}`,
      operation: "update" as const,
      baseRevision,
      provenance,
      target: "profile" as const,
      value: { field, value },
    })),
    ...items.skills.map((value, index) => ({
      source: "cv" as const,
      idempotencyKey: `cv:${id}:skill:${index}`,
      operation: "add" as const,
      baseRevision,
      provenance,
      target: "skill" as const,
      value,
    })),
    ...items.experience.map((value, index) => ({
      source: "cv" as const,
      idempotencyKey: `cv:${id}:experience:${index}`,
      operation: "add" as const,
      baseRevision,
      provenance,
      target: "experience" as const,
      value: {
        kind: value.kind as "job" | "internship" | "volunteer",
        title: value.title,
        organisation: value.organisation,
        startMonth: value.startMonth,
        endMonth: value.endMonth || null,
        description: value.description || null,
      },
    })),
    ...items.education.map((value, index) => ({
      source: "cv" as const,
      idempotencyKey: `cv:${id}:education:${index}`,
      operation: "add" as const,
      baseRevision,
      provenance,
      target: "education" as const,
      value: {
        ...value,
        startMonth: value.startMonth || null,
        endMonth: value.endMonth || null,
        description: value.description || null,
      },
    })),
    ...items.projects.map((value, index) => ({
      source: "cv" as const,
      idempotencyKey: `cv:${id}:project:${index}`,
      operation: "add" as const,
      baseRevision,
      provenance,
      target: "project" as const,
      value: {
        name: value.name,
        contribution: value.contribution || null,
        description: value.description || null,
        url: value.url || null,
        startMonth: value.startMonth || null,
        endMonth: value.endMonth || null,
      },
    })),
  ];
  const result = await applySharedProfileSuggestions(user.id, suggestions);
  const added = result.applied.length;
  const problems =
    result.kind === "invalid"
      ? ["One or more reviewed CV values were invalid; no profile changes were applied."]
      : result.conflicts.map(
          () => "A reviewed value conflicted with existing profile information.",
        );

  await settleMyCvApply(user, id, added);
  // No revalidation here: any revalidation in a Server Action re-renders the current route, which
  // would unmount this review form and its result (including the items that could not be added).
  // The profile and this page are dynamic and read fresh data on their next request.
  return { status: "done", added, problems };
}

export async function dismissCvSuggestionsAction(
  _previous: DocumentActionState,
  form: FormData,
): Promise<DocumentActionState> {
  const user = await requireUser();
  if (!(await markMyCvReviewed(user, idOf(form), "dismissed"))) {
    return { status: "error", message: "These suggestions are no longer waiting for review." };
  }
  revalidatePath("/profile/import");
  return { status: "idle" };
}

/** Immediate deletion of the file, its text and its suggestions (the owner's right, ADR 0017). */
export async function deleteCvAction(
  _previous: DocumentActionState,
  form: FormData,
): Promise<DocumentActionState> {
  const user = await requireUser();
  const result = await deleteMyCv(user, idOf(form));
  if (!result.ok) {
    return {
      status: "error",
      message:
        result.reason === "storage_unavailable"
          ? "The stored file could not be deleted right now, so nothing was deleted. Please try again."
          : "This CV was already deleted.",
    };
  }
  revalidatePath("/profile/import");
  return { status: "idle" };
}
