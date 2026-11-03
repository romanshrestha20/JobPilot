"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/identity/server";
import { type EntryFormState, addEntryState, readEntryForm, updateEntryState } from "../entry-form";
import { addMyEducation, removeMyEducation, updateMyEducation } from "../index";
import {
  EDUCATION_FIELDS,
  EMPTY_EDUCATION_FORM_VALUES,
  type EducationField,
  toEducationFormValues,
} from "./form";
import { EDUCATION_LIMITS } from "./validation";

type State = EntryFormState<EducationField>;

/** Server Action behind the "add education" form; the owner is always the session user. */
export async function addEducationAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const values = readEntryForm(formData, EDUCATION_FIELDS);
  const result = await addMyEducation(user, values);
  if (result.ok) revalidatePath("/profile");
  return addEntryState(values, result, {
    empty: EMPTY_EDUCATION_FORM_VALUES,
    added: (entry) => `Added ${entry.institution}.`,
    limit: `You can keep up to ${EDUCATION_LIMITS.maxEntries} education entries. Remove one to add another.`,
  });
}

/** Server Action behind an entry's edit form. The id is untrusted and scoped to the owner in SQL. */
export async function updateEducationAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const id = formData.get("id");
  const values = readEntryForm(formData, EDUCATION_FIELDS);
  const result = await updateMyEducation(user, typeof id === "string" ? id : "", values);
  if (result.ok || result.reason === "not_found") revalidatePath("/profile");
  return updateEntryState(values, result, {
    toValues: toEducationFormValues,
    saved: (entry) => `Saved ${entry.institution}.`,
    notFound: "This entry no longer exists. Reload the page to see your current education.",
  });
}

/** Someone else's, a missing and a malformed id are all a no-op. */
export async function deleteEducationAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = formData.get("id");
  await removeMyEducation(user, typeof id === "string" ? id : "");
  revalidatePath("/profile");
}
