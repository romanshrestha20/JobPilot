import { z } from "zod";
import { JOB_STATUSES, type JobStatus } from "../validation";

export const TRACKING_LIMITS = {
  noteBody: 4_000,
  /** Notes kept per job. Bounds the rows a job can collect and what the page loads. */
  notesPerJob: 100,
  /** Status changes shown in the history. */
  historyShown: 50,
  searchQuery: 100,
} as const;

/** Earliest and latest date accepted for the application dates (repeated as CHECK constraints). */
export const DATE_RANGE = { min: "2000-01-01", max: "2100-12-31" } as const;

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

/** `YYYY-MM-DD` that is a real calendar day inside the accepted range. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value >= DATE_RANGE.min &&
    value <= DATE_RANGE.max
  );
}

const optionalDate = (label: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) => value === "" || isCalendarDate(value),
      `${label} must be a real date between ${DATE_RANGE.min} and ${DATE_RANGE.max}.`,
    )
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);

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
