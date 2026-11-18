import { z } from "zod";
import {
  END_BEFORE_START,
  endsBeforeStart,
  hasControlCharacters,
  type LinkedSkill,
  linkedSkillIds,
  optionalMonth,
  optionalText,
  requiredLine,
} from "../entry-fields";

export const PROJECT_LIMITS = {
  maxEntries: 30,
  nameMax: 120,
  contributionMax: 500,
  descriptionMax: 1000,
  urlMax: 2048,
} as const;

const LINK_MESSAGE = "Enter a full link that starts with https:// or http://.";

/**
 * A link the candidate gives for a project. Only `http(s)` (written in lower case, as the
 * database CHECK expects). It is shown as a link and never fetched by the server.
 */
const projectUrl = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .pipe(
    z
      .string()
      .max(PROJECT_LIMITS.urlMax, `Use at most ${PROJECT_LIMITS.urlMax} characters.`)
      .refine((value) => !hasControlCharacters(value, false), LINK_MESSAGE)
      .regex(/^https?:\/\/\S+$/, LINK_MESSAGE)
      .pipe(z.url({ protocol: /^https?$/, error: LINK_MESSAGE }))
      .nullable(),
  )
  .nullable();

/**
 * Editable project fields. Strict on purpose: `id`, `userId`, timestamps and any other unknown key
 * are rejected. An edit replaces every field. `contribution` is what the candidate did and is kept
 * apart from `description` (what the project is), because only the contribution can later support
 * a claim about the candidate (ADR 0008).
 */
export const projectInputSchema = z
  .strictObject({
    name: requiredLine(PROJECT_LIMITS.nameMax, "Enter the project name."),
    contribution: optionalText(PROJECT_LIMITS.contributionMax, { multiline: true }),
    description: optionalText(PROJECT_LIMITS.descriptionMax, { multiline: true }),
    url: projectUrl,
    startMonth: optionalMonth,
    endMonth: optionalMonth,
    skillIds: linkedSkillIds,
  })
  .refine((value) => !endsBeforeStart(value), END_BEFORE_START);

export type ProjectInput = z.output<typeof projectInputSchema>;

/** What callers receive. Deliberately omits `userId`. Months are `YYYY-MM`. */
export type CandidateProjectDto = {
  id: string;
  name: string;
  contribution: string | null;
  description: string | null;
  url: string | null;
  startMonth: string | null;
  endMonth: string | null;
  /** The candidate's own skills they used in this project. */
  skills: LinkedSkill[];
  updatedAt: Date;
};
