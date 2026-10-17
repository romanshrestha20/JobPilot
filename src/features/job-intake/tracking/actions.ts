"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { requireUser } from "@/features/identity/server";
import { addMyJobNote, deleteMyJobNote, updateMyJobDates } from "../index";
import { readDatesForm, readNoteForm, toFieldErrors } from "./form";
import type { DatesFormState, NoteFormState } from "./form";
import { TRACKING_LIMITS } from "./validation";

const idOf = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/**
 * Adds a note to one of the signed-in user's jobs. The job id arrives as a form field, so it is
 * untrusted: it is validated and the insert is scoped to the session user. Someone else's, a
 * missing and a malformed id are all a plain 404.
 */
export async function addNoteAction(
  _previous: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const values = readNoteForm(formData);
  const result = await addMyJobNote(user, jobId, values);

  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    if (result.reason === "limit") {
      return {
        status: "error",
        body: values.body,
        message: `A job can have at most ${TRACKING_LIMITS.notesPerJob} notes. Delete one to add another.`,
      };
    }
    return {
      status: "error",
      body: values.body,
      message: toFieldErrors(result.errors).body ?? "The note could not be added.",
    };
  }
  revalidatePath(`/jobs/${jobId}`);
  return { status: "success", message: "Note added." };
}

/** Deletes one note of the signed-in user. Someone else's, a missing and a malformed id are a 404. */
export async function deleteNoteAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const deleted = await deleteMyJobNote(user, jobId, idOf(formData, "noteId"));
  if (!deleted) notFound();
  revalidatePath(`/jobs/${jobId}`);
}

/** Saves the applied and follow-up dates of one of the signed-in user's jobs. */
export async function updateDatesAction(
  _previous: DatesFormState,
  formData: FormData,
): Promise<DatesFormState> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const values = readDatesForm(formData);
  const result = await updateMyJobDates(user, jobId, values);

  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    return {
      status: "error",
      values,
      fieldErrors: result.reason === "invalid" ? toFieldErrors(result.errors) : {},
    };
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
  return { status: "success", message: "Dates saved." };
}
