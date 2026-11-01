import { z } from "zod";

export const DRAFT_SCHEMA_VERSION = 1;

export const OUTPUT_LIMITS = {
  summary: 700,
  bullet: 260,
  bullets: 6,
  paragraph: 800,
  paragraphs: 5,
  cites: 8,
} as const;

// One line of plain text: no control or format characters.
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value), "Remove special characters.");

const cites = z.array(z.string().trim().min(1).max(40)).min(1).max(OUTPUT_LIMITS.cites);

const item = (max: number) => z.strictObject({ text: line(max), cites });

/** What the model is asked to return for CV tailoring. Strict: unknown keys are rejected. */
export const cvOutputSchema = z.strictObject({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  summary: item(OUTPUT_LIMITS.summary),
  bullets: z.array(item(OUTPUT_LIMITS.bullet)).max(OUTPUT_LIMITS.bullets),
});
export type CvOutput = z.output<typeof cvOutputSchema>;

/** How many paragraphs the model must write. Grounding may still leave fewer to store. */
export const LETTER_PARAGRAPHS = { min: 2, max: 3 } as const;

/**
 * What the model is asked to return for a cover letter body. The paragraph count is part of the
 * JSON Schema Ollama constrains generation with, so a one-paragraph answer cannot be written
 * (the prompt alone did not hold: docs/ai-eval.md).
 */
export const coverOutputSchema = z.strictObject({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  paragraphs: z
    .array(item(OUTPUT_LIMITS.paragraph))
    .min(LETTER_PARAGRAPHS.min)
    .max(LETTER_PARAGRAPHS.max),
});
export type CoverOutput = z.output<typeof coverOutputSchema>;

/**
 * The shapes stored in `job_draft.content` after grounding. Read again with these strict
 * schemas before anything is shown, so a damaged or hand-edited row is refused.
 */
const storedItem = z.strictObject({
  text: line(OUTPUT_LIMITS.paragraph),
  cites: z.array(z.string().min(1).max(40)).min(1).max(OUTPUT_LIMITS.cites),
});

export const cvContentSchema = z.strictObject({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  kind: z.literal("cv_tailoring"),
  summary: storedItem,
  /** Display names of the candidate's own skills, most relevant to the job first. */
  skills: z.array(z.string().min(1).max(80)).max(50),
  bullets: z.array(storedItem).max(OUTPUT_LIMITS.bullets),
});
export type CvContent = z.output<typeof cvContentSchema>;

export const coverContentSchema = z.strictObject({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  kind: z.literal("cover_letter"),
  greeting: z.string().min(1).max(260),
  paragraphs: z.array(storedItem).min(1).max(OUTPUT_LIMITS.paragraphs),
  closing: z.string().min(1).max(60),
});
export type CoverContent = z.output<typeof coverContentSchema>;

export type DraftContent = CvContent | CoverContent;

export function parseContent(kind: "cv_tailoring" | "cover_letter", value: unknown) {
  const parsed = (kind === "cv_tailoring" ? cvContentSchema : coverContentSchema).safeParse(value);
  return parsed.success ? (parsed.data as DraftContent) : null;
}
