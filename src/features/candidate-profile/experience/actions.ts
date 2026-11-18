"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/identity/server";
import { type EntryFormState, addEntryState, readEntryForm, updateEntryState } from "../entry-form";
import { addMyExperience, removeMyExperience, updateMyExperience } from "../index";
import {
  EMPTY_EXPERIENCE_FORM_VALUES,
  EXPERIENCE_FIELDS,
  EXPERIENCE_MULTI_FIELDS,
  type ExperienceField,
  toExperienceFormValues,
} from "./form";
import { EXPERIENCE_LIMITS } from "./validation";

type State = EntryFormState<ExperienceField>;

/**
 * Server Action behind the "add experience" form. Authentication happens here, server-side
 * (`requireUser` redirects when signed out); the owner is always the session user.
 */
export async function addExperienceAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const values = readEntryForm(formData, EXPERIENCE_FIELDS, EXPERIENCE_MULTI_FIELDS);
  const result = await addMyExperience(user, values);
  if (result.ok) revalidatePath("/profile");
  return addEntryState(values, result, {
    empty: EMPTY_EXPERIENCE_FORM_VALUES,
    added: (entry) => `Added ${entry.title}.`,
    limit: `You can keep up to ${EXPERIENCE_LIMITS.maxEntries} experience entries. Remove one to add another.`,
  });
}

/**
 * Server Action behind an entry's edit form. The id arrives as a form field, so it is untrusted:
 * the service validates it and the update is scoped to the session user in SQL.
 */
export async function updateExperienceAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const id = formData.get("id");
  const values = readEntryForm(formData, EXPERIENCE_FIELDS, EXPERIENCE_MULTI_FIELDS);
  const result = await updateMyExperience(user, typeof id === "string" ? id : "", values);
  if (result.ok || result.reason === "not_found") revalidatePath("/profile");
  return updateEntryState(values, result, {
    toValues: toExperienceFormValues,
    saved: (entry) => `Saved ${entry.title}.`,
    notFound: "This entry no longer exists. Reload the page to see your current experience.",
  });
}

/** Someone else's, a missing and a malformed id are all a no-op. */
export async function deleteExperienceAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = formData.get("id");
  await removeMyExperience(user, typeof id === "string" ? id : "");
  revalidatePath("/profile");
}
