import { z } from "zod";
import { DATE_RANGE, isCalendarDate, optionalDate } from "../dates";
import { JOB_STATUSES, type JobStatus } from "../validation";

export const TRACKING_LIMITS = {
  noteBody: 4_000,
  /** Notes kept per job. Bounds the rows a job can collect and what the page loads. */
  notesPerJob: 100,
  /** Status changes shown in the history. */
  historyShown: 50,
  searchQuery: 100,
  /** Interview records kept per job; bounds the rows and what the page loads. */
  interviewsPerJob: 30,
  interviewNotes: 2_000,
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

/**
 * Interviews are records alongside the six job statuses (the status list itself is unchanged).
 * The kinds follow the stages the roadmap names; the outcome is that round's result. The final
 * result of the application stays the job status (Offered, Rejected, Withdrawn) and its history.
 */
export const INTERVIEW_KINDS = [
  "screening",
  "technical",
  "behavioural",
  "assessment",
  "final",
  "other",
] as const;
export type InterviewKind = (typeof INTERVIEW_KINDS)[number];

export const INTERVIEW_KIND_LABELS: Record<InterviewKind, string> = {
  screening: "Screening",
  technical: "Technical",
  behavioural: "Behavioural",
  assessment: "Assessment",
  final: "Final",
  other: "Other",
};

export const INTERVIEW_OUTCOMES = ["pending", "passed", "not_passed", "cancelled"] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const INTERVIEW_OUTCOME_LABELS: Record<InterviewOutcome, string> = {
  pending: "Awaiting result",
  passed: "Passed",
  not_passed: "Not passed",
  cancelled: "Cancelled",
};

export const interviewIdSchema = z.uuid();

const requiredDate = (label: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) => isCalendarDate(value),
      `${label} must be a real date between ${DATE_RANGE.min} and ${DATE_RANGE.max}.`,
    );

export const interviewInputSchema = z.strictObject({
  scheduledOn: requiredDate("Interview date"),
  kind: z.enum(INTERVIEW_KINDS, "Choose the kind of interview."),
  outcome: z.enum(INTERVIEW_OUTCOMES, "Choose a result.").default("pending"),
  notes: z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(
      z
        .string()
        .max(
          TRACKING_LIMITS.interviewNotes,
          `Interview notes must be at most ${TRACKING_LIMITS.interviewNotes} characters.`,
        )
        .refine((value) => !NOTE_CONTROL.test(value), "The notes contain invalid characters."),
    )
    .transform((value) => (value === "" ? null : value))
    .optional()
    .transform((value) => value ?? null),
});
export type InterviewInput = z.output<typeof interviewInputSchema>;

export const interviewOutcomeInputSchema = z.strictObject({
  outcome: z.enum(INTERVIEW_OUTCOMES, "Choose a result."),
});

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

export type InterviewDto = {
  id: string;
  scheduledOn: string;
  kind: InterviewKind;
  outcome: InterviewOutcome;
  notes: string | null;
  createdAt: Date;
};

export type TrackingDto = {
  notes: NoteDto[];
  history: StatusChangeDto[];
  interviews: InterviewDto[];
};

export { JOB_STATUSES };
