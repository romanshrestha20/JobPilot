import { z } from "zod";
import { optionalDate } from "./dates";

export const JOB_LIMITS = {
  title: 200,
  company: 200,
  location: 200,
  category: 60,
  sourceUrl: 2048,
  description: 20_000,
} as const;

// Single-line fields: no control characters (newlines, NUL, ...).
const CONTROL = /[\u0000-\u001f\u007f]/;
// Descriptions may contain tabs and line breaks, but never NUL or other control characters
// (PostgreSQL rejects NUL, and the others have no place in a posting).
const DESCRIPTION_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const requiredLine = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .refine((value) => !CONTROL.test(value), `${label} must be a single line of plain text.`);

// A web address is not a place. Catches a pasted link (with a scheme, or starting with www.).
const WEB_ADDRESS = /(?:[a-z][a-z0-9+.-]*:\/\/|(?:^|\s)www\.)/i;

const optionalLine = (label: string, max: number, options: { rejectWebAddress?: boolean } = {}) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .refine((value) => !CONTROL.test(value), `${label} must be a single line of plain text.`)
    .refine(
      (value) => !options.rejectWebAddress || !WEB_ADDRESS.test(value),
      `${label} should be a place such as "Helsinki" or "Remote". Put web addresses in the link field.`,
    )
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);

const optionalHttpUrl = z
  .string()
  .trim()
  .max(JOB_LIMITS.sourceUrl, `Link must be at most ${JOB_LIMITS.sourceUrl} characters.`)
  .refine((value) => !CONTROL.test(value) && !/\s/.test(value), "Enter a valid web address.")
  .refine((value) => {
    if (value === "") return true;
    try {
      const url = new URL(value);
      return (
        (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
      );
    } catch {
      return false;
    }
  }, "Enter a link starting with http:// or https:// (without a username or password).")
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const description = z
  .string()
  // Normalize line endings only; the rest of the text is kept as written.
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(
    z
      .string()
      .min(1, "Description is required.")
      .max(
        JOB_LIMITS.description,
        `Description must be at most ${JOB_LIMITS.description} characters.`,
      )
      .refine(
        (value) => !DESCRIPTION_CONTROL.test(value),
        "Description contains invalid characters.",
      ),
  );

/**
 * Fields a user may submit. Strict on purpose: `id`, `userId`, timestamps and any other
 * unknown key are rejected instead of ignored, so ownership can never come from client input.
 */
export const jobInputSchema = z.strictObject({
  title: requiredLine("Title", JOB_LIMITS.title),
  company: requiredLine("Company", JOB_LIMITS.company),
  location: optionalLine("Location", JOB_LIMITS.location, { rejectWebAddress: true }),
  sourceUrl: optionalHttpUrl,
  /** The user's own grouping ("Backend", "Data", "Dream companies"). Plain text, never sent to a model. */
  category: optionalLine("Category", JOB_LIMITS.category),
  /** The employer's last day to apply, as a calendar day. */
  deadlineOn: optionalDate("Application deadline"),
  description,
});

export type JobInput = z.output<typeof jobInputSchema>;

export const jobIdSchema = z.uuid();

/**
 * Application status of a saved job (the current status; changes are recorded in `application_event`). The database repeats
 * this list as a CHECK constraint, built from this constant in schema.ts.
 */
export const JOB_STATUSES = [
  "saved",
  "applied",
  "interviewing",
  "offered",
  "rejected",
  "withdrawn",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const DEFAULT_JOB_STATUS: JobStatus = "saved";

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  interviewing: "Interviewing",
  offered: "Offered",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const jobStatusSchema = z.enum(JOB_STATUSES, { error: "Choose a status from the list." });

/** Input of the dedicated status-change operation. Strict: nothing but `status` is accepted. */
export const jobStatusInputSchema = z.strictObject({ status: jobStatusSchema });

/** A status from untrusted input (e.g. a `?status=` filter), or undefined when it is not one. */
export function parseJobStatus(value: unknown): JobStatus | undefined {
  const parsed = jobStatusSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Full posting as returned to the owner. */
export type JobDto = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  sourceUrl: string | null;
  category: string | null;
  description: string;
  status: JobStatus;
  /** Calendar days as `YYYY-MM-DD`; null when not set. */
  appliedOn: string | null;
  followUpOn: string | null;
  deadlineOn: string | null;
  /** Where the job was imported from (ADR 0018), or null for a job entered by hand. */
  importSource: "greenhouse" | "lever" | null;
  importedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** List rows omit the (large) description and the import details. */
export type JobSummaryDto = Omit<
  JobDto,
  "description" | "updatedAt" | "importSource" | "importedAt"
>;

/** The deadline filter on the job list: only "soon" exists; anything else means no filter. */
export function parseDeadlineFilter(value: unknown): "soon" | undefined {
  return value === "soon" ? "soon" : undefined;
}

const FILTER_CONTROL = /[\u0000-\u001f\u007f]/g;

/** A company, location or category filter from untrusted input, or undefined when none is left. */
export function parseFacetValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(FILTER_CONTROL, " ").replace(/\s+/g, " ").trim();
  if (cleaned === "") return undefined;
  return cleaned.slice(0, JOB_LIMITS.company);
}
