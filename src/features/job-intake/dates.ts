import { z } from "zod";

/** Earliest and latest date accepted for a job's dates (repeated as CHECK constraints). */
export const DATE_RANGE = { min: "2000-01-01", max: "2100-12-31" } as const;

/** `YYYY-MM-DD` that is a real calendar day inside the accepted range. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value >= DATE_RANGE.min &&
    value <= DATE_RANGE.max
  );
}

/** An optional calendar day from a form: "" or absent is null. */
export const optionalDate = (label: string) =>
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
