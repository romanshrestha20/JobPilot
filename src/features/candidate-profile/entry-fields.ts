import { z } from "zod";

/**
 * Field rules shared by the profile's entries (experience, education, projects) and skills.
 * Control characters (other than line breaks and tabs in multi-line text) never belong in a
 * profile field.
 */
export const hasControlCharacters = (value: string, allowWhitespace: boolean) =>
  (allowWhitespace ? /[^\P{Cc}\n\r\t]/u : /\p{Cc}/u).test(value) || /\p{Cf}/u.test(value);

const SPECIAL_CHARACTERS = "Remove special characters.";

/** A required one-line text: trimmed, 1 to `max` characters. */
export function requiredLine(max: number, emptyMessage: string) {
  return z
    .string()
    .refine((value) => !hasControlCharacters(value, false), SPECIAL_CHARACTERS)
    .transform((value) => value.trim())
    .pipe(z.string().min(1, emptyMessage).max(max, `Use at most ${max} characters.`));
}

/** An optional text: trimmed; empty becomes `null`. `multiline` allows line breaks and tabs. */
export function optionalText(max: number, { multiline }: { multiline: boolean }) {
  return z
    .string()
    .refine((value) => !hasControlCharacters(value, multiline), SPECIAL_CHARACTERS)
    .transform((value) => value.trim())
    .pipe(z.string().max(max, `Use at most ${max} characters.`))
    .transform((value) => (value === "" ? null : value))
    .nullable();
}

export const MONTH_RANGE = { minYear: 1950, maxYear: 2100 } as const;

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_MESSAGE = "Enter a month as YYYY-MM, for example 2024-05.";

/**
 * A month as `YYYY-MM` (what `<input type="month">` submits, and what a person types where the
 * browser shows a plain text box). CVs give months; asking for a day would invent precision.
 * Stored as the first day of the month (see `toStoredMonth`).
 */
const monthSchema = z
  .string()
  .trim()
  .regex(MONTH_PATTERN, MONTH_MESSAGE)
  .refine((value) => {
    const year = Number(value.slice(0, 4));
    return year >= MONTH_RANGE.minYear && year <= MONTH_RANGE.maxYear;
  }, `Use a year between ${MONTH_RANGE.minYear} and ${MONTH_RANGE.maxYear}.`);

export const requiredMonth = z
  .string("Enter the start month.")
  .trim()
  .min(1, "Enter the start month.")
  .pipe(monthSchema);

/** An optional month; empty or `null` means "not given" (or, for an end month, "ongoing"). */
export const optionalMonth = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .pipe(monthSchema.nullable())
  .nullable();

/** `YYYY-MM` strings compare correctly as text. */
export function endsBeforeStart(range: { startMonth: string | null; endMonth: string | null }) {
  return range.startMonth !== null && range.endMonth !== null && range.endMonth < range.startMonth;
}

export const END_BEFORE_START = {
  message: "The end month cannot be before the start month.",
  path: ["endMonth"],
};

/** `YYYY-MM` to the stored `date` value (the first of the month) and back. */
export const toStoredMonth = (month: string | null) => (month === null ? null : `${month}-01`);
export const fromStoredMonth = (date: string | null) => (date === null ? null : date.slice(0, 7));

const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "May 2024", from `YYYY-MM`. */
export function formatMonth(month: string): string {
  return MONTH_FORMAT.format(new Date(`${month}-01T00:00:00Z`));
}

/** "May 2024 – Present", "May 2024 – Jun 2025", or `null` when no month is known. */
export function formatMonthRange(startMonth: string | null, endMonth: string | null) {
  if (startMonth === null) return endMonth === null ? null : `Until ${formatMonth(endMonth)}`;
  return `${formatMonth(startMonth)} – ${endMonth === null ? "Present" : formatMonth(endMonth)}`;
}

export const entryIdSchema = z.uuid();

export const MAX_LINKED_SKILLS = 15;

/**
 * The candidate's own skills used in an entry, as the form sends them: ids joined by commas (see
 * `readEntryForm`). Only ids are accepted here; the repository links only ids the user owns.
 */
export const linkedSkillIds = z
  .string()
  .default("")
  .transform((value) => [
    ...new Set(
      value
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ])
  .pipe(
    z
      .array(z.uuid("Choose skills from your list."))
      .max(MAX_LINKED_SKILLS, `Choose at most ${MAX_LINKED_SKILLS} skills.`),
  );

/** A skill linked to an entry, as callers see it. */
export type LinkedSkill = { id: string; name: string };
