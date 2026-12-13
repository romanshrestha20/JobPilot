"use server";

import { revalidatePath } from "next/cache";
import {
  addMyEducation,
  addMyExperience,
  addMyProject,
  addMySkill,
  updateMyProfile,
} from "@/features/candidate-profile";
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
  const suggestions = await getMyCvSuggestions(user, id);
  if (!suggestions)
    return { status: "error", message: "These suggestions are no longer waiting for review." };
  const items = readAcceptedItems(form, suggestions.proposal);
  if (countAccepted(items) === 0) {
    return { status: "error", message: "Tick at least one suggestion, or choose “Dismiss all”." };
  }
  if (!(await markMyCvReviewed(user, id, "applied"))) {
    return { status: "error", message: "These suggestions are no longer waiting for review." };
  }

  let added = 0;
  const problems: string[] = [];
  if (Object.keys(items.profile).length > 0) {
    const result = await updateMyProfile(user, items.profile);
    if (result.ok) added += Object.keys(items.profile).length;
    else
      problems.push(`Headline, summary or location: ${result.errors[0]?.message ?? "not valid"}`);
  }
  for (const skill of items.skills) {
    const result = await addMySkill(user, skill);
    if (result.ok) added += 1;
    else
      problems.push(
        `Skill “${skill.name.slice(0, 80)}”: ${
          result.reason === "duplicate"
            ? "already on your profile"
            : result.reason === "limit_reached"
              ? "you have the maximum number of skills"
              : result.reason === "invalid"
                ? (result.errors[0]?.message ?? "not valid")
                : "not valid"
        }`,
      );
  }
  const entries = [
    ...items.experience.map((input) => ({
      label: `Role “${input.title.slice(0, 80)}”`,
      run: () => addMyExperience(user, input),
    })),
    ...items.education.map((input) => ({
      label: `Education “${input.institution.slice(0, 80)}”`,
      run: () => addMyEducation(user, input),
    })),
    ...items.projects.map((input) => ({
      label: `Project “${input.name.slice(0, 80)}”`,
      run: () => addMyProject(user, input),
    })),
  ];
  for (const entry of entries) {
    const result = await entry.run();
    if (result.ok) added += 1;
    else
      problems.push(
        `${entry.label}: ${
          result.reason === "invalid"
            ? (result.errors[0]?.message ?? "not valid")
            : "you have the maximum number of entries"
        }`,
      );
  }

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
