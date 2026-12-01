"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { requireUser } from "@/features/identity/server";
import {
  addMyJobInterview,
  addMyJobNote,
  deleteMyJobInterview,
  deleteMyJobNote,
  updateMyJobDates,
  updateMyJobInterviewOutcome,
} from "../index";
import {
  readDatesForm,
  readInterviewForm,
  readNoteForm,
  readOutcomeForm,
  toFieldErrors,
} from "./form";
import type { DatesFormState, InterviewFormState, NoteFormState, OutcomeFormState } from "./form";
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

/**
 * Records an interview on one of the signed-in user's jobs. Same rules as notes: the job id is an
 * untrusted form field, only the named fields are read, and a job that is not the user's is a 404.
 */
export async function addInterviewAction(
  _previous: InterviewFormState,
  formData: FormData,
): Promise<InterviewFormState> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const values = readInterviewForm(formData);
  const result = await addMyJobInterview(user, jobId, values);

  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    if (result.reason === "limit") {
      return {
        status: "error",
        values,
        fieldErrors: {},
        message: `A job can have at most ${TRACKING_LIMITS.interviewsPerJob} interviews. Delete one to add another.`,
      };
    }
    return { status: "error", values, fieldErrors: toFieldErrors(result.errors) };
  }
  revalidatePath(`/jobs/${jobId}`);
  return { status: "success", message: "Interview added." };
}

/** Sets the result of one interview of the signed-in user. Not theirs, missing or malformed: 404. */
export async function updateInterviewOutcomeAction(
  _previous: OutcomeFormState,
  formData: FormData,
): Promise<OutcomeFormState> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const result = await updateMyJobInterviewOutcome(
    user,
    jobId,
    idOf(formData, "interviewId"),
    readOutcomeForm(formData),
  );
  if (!result.ok) {
    if (result.reason === "not_found") notFound();
    return { status: "error", message: "Choose a result." };
  }
  revalidatePath(`/jobs/${jobId}`);
  return { status: "success", message: "Result saved." };
}

/** Deletes one interview of the signed-in user. Not theirs, missing or malformed: 404. */
export async function deleteInterviewAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const jobId = idOf(formData, "jobId");
  const deleted = await deleteMyJobInterview(user, jobId, idOf(formData, "interviewId"));
  if (!deleted) notFound();
  revalidatePath(`/jobs/${jobId}`);
}
