"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/identity/server";
import { type EntryFormState, addEntryState, readEntryForm, updateEntryState } from "../entry-form";
import { addMyProject, removeMyProject, updateMyProject } from "../index";
import {
  EMPTY_PROJECT_FORM_VALUES,
  PROJECT_FIELDS,
  PROJECT_MULTI_FIELDS,
  type ProjectField,
  toProjectFormValues,
} from "./form";
import { PROJECT_LIMITS } from "./validation";

type State = EntryFormState<ProjectField>;

/** Server Action behind the "add project" form; the owner is always the session user. */
export async function addProjectAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const values = readEntryForm(formData, PROJECT_FIELDS, PROJECT_MULTI_FIELDS);
  const result = await addMyProject(user, values);
  if (result.ok) revalidatePath("/profile");
  return addEntryState(values, result, {
    empty: EMPTY_PROJECT_FORM_VALUES,
    added: (entry) => `Added ${entry.name}.`,
    limit: `You can keep up to ${PROJECT_LIMITS.maxEntries} projects. Remove one to add another.`,
  });
}

/** Server Action behind an entry's edit form. The id is untrusted and scoped to the owner in SQL. */
export async function updateProjectAction(_previous: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  const id = formData.get("id");
  const values = readEntryForm(formData, PROJECT_FIELDS, PROJECT_MULTI_FIELDS);
  const result = await updateMyProject(user, typeof id === "string" ? id : "", values);
  if (result.ok || result.reason === "not_found") revalidatePath("/profile");
  return updateEntryState(values, result, {
    toValues: toProjectFormValues,
    saved: (entry) => `Saved ${entry.name}.`,
    notFound: "This project no longer exists. Reload the page to see your current projects.",
  });
}

/** Someone else's, a missing and a malformed id are all a no-op. */
export async function deleteProjectAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = formData.get("id");
  await removeMyProject(user, typeof id === "string" ? id : "");
  revalidatePath("/profile");
}
