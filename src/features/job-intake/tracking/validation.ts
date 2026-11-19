import { z } from "zod";
import { DATE_RANGE, optionalDate } from "../dates";
import { JOB_STATUSES, type JobStatus } from "../validation";

export const TRACKING_LIMITS = {
  noteBody: 4_000,
  /** Notes kept per job. Bounds the rows a job can collect and what the page loads. */
  notesPerJob: 100,
  /** Status changes shown in the history. */
  historyShown: 50,
  searchQuery: 100,
} as const;

export { DATE_RANGE };

// Notes may contain tabs and line breaks, but never NUL or other control characters.
const NOTE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const noteInputSchema = z.strictObject({
  body: z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(
      z
        .string()
        .min(1, "Write a note before adding it.")
        .max(
          TRACKING_LIMITS.noteBody,
          `A note must be at most ${TRACKING_LIMITS.noteBody} characters.`,
        )
        .refine((value) => !NOTE_CONTROL.test(value), "The note contains invalid characters."),
    ),
});
export type NoteInput = z.output<typeof noteInputSchema>;

export const noteIdSchema = z.uuid();

/** Both dates are replaced together; an empty value clears one. Strict like every other input. */
export const datesInputSchema = z.strictObject({
  appliedOn: optionalDate("Applied date"),
  followUpOn: optionalDate("Follow-up date"),
});
export type DatesInput = z.output<typeof datesInputSchema>;

/** The follow-up filter on the job list: only "due" exists; anything else means no filter. */
export function parseFollowUpFilter(value: unknown): "due" | undefined {
  return value === "due" ? "due" : undefined;
}

const SEARCH_CONTROL = /[\u0000-\u001f\u007f]/g;

/** A free-text search term from untrusted input, or undefined when nothing usable is left. */
export function parseSearchQuery(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(SEARCH_CONTROL, " ").replace(/\s+/g, " ").trim();
  if (cleaned === "") return undefined;
  return cleaned.slice(0, TRACKING_LIMITS.searchQuery);
}

export type NoteDto = { id: string; body: string; createdAt: Date };

export type StatusChangeDto = {
  id: string;
  fromStatus: JobStatus;
  toStatus: JobStatus;
  createdAt: Date;
};

export type TrackingDto = { notes: NoteDto[]; history: StatusChangeDto[] };

export { JOB_STATUSES };
