import { z } from "zod";

/**
 * What the model is asked to return (`cv-extract.v1`). Deliberately loose on shape details a 7B
 * model gets wrong (unknown keys are dropped), strict on sizes. Contact details are not part of
 * it: JobPilot does not need them and does not ask for them.
 */
const text = (max: number) => z.string().max(max);
const optional = (max: number) => text(max).nullable();

export const extractionOutputSchema = z.object({
  headline: optional(200),
  summary: optional(2000),
  location: optional(200),
  skills: z.array(text(80)).max(60),
  experience: z
    .array(
      z.object({
        title: text(200),
        organisation: text(200),
        start: optional(20),
        end: optional(20),
        description: optional(2000),
      }),
    )
    .max(30),
  education: z
    .array(
      z.object({
        institution: text(200),
        qualification: optional(200),
        fieldOfStudy: optional(200),
        start: optional(20),
        end: optional(20),
      }),
    )
    .max(10),
  projects: z.array(z.object({ name: text(200), description: optional(1000) })).max(30),
});
export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;

/** `YYYY-MM`, or null when the CV gives no month (the user then fills it in). */
const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .nullable();

/**
 * What is stored in `cv_document.proposal` after grounding: suggestions, never profile data. The
 * version lets a later reader refuse a shape it does not know.
 */
export const proposalSchema = z.strictObject({
  schemaVersion: z.literal(1),
  headline: text(120).nullable(),
  summary: text(2000).nullable(),
  location: text(120).nullable(),
  skills: z.array(text(80)).max(50),
  experience: z
    .array(
      z.strictObject({
        title: text(120),
        organisation: text(120),
        startMonth: month,
        endMonth: month,
        description: text(1000).nullable(),
      }),
    )
    .max(30),
  education: z
    .array(
      z.strictObject({
        institution: text(120),
        qualification: text(120).nullable(),
        fieldOfStudy: text(120).nullable(),
        startMonth: month,
        endMonth: month,
      }),
    )
    .max(10),
  projects: z
    .array(z.strictObject({ name: text(120), description: text(1000).nullable() }))
    .max(30),
  /** How many suggested items grounding removed. A count, never the items. */
  dropped: z.number().int().min(0),
});
export type Proposal = z.infer<typeof proposalSchema>;

export function isEmptyProposal(proposal: Proposal): boolean {
  return (
    !proposal.headline &&
    !proposal.summary &&
    !proposal.location &&
    proposal.skills.length === 0 &&
    proposal.experience.length === 0 &&
    proposal.education.length === 0 &&
    proposal.projects.length === 0
  );
}
