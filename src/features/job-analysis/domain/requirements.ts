import { z } from "zod";

/**
 * Bump when the shape changes, so stored or evaluated results can be told apart. Version 2 adds
 * education, experience and responsibility quotes and the keyword counts; stored version 1 rows
 * are still read (those fields are then absent: "not extracted", not "none stated").
 */
export const REQUIREMENTS_SCHEMA_VERSION = 2;

export const REQUIREMENT_LIMITS = {
  skills: 30,
  skillName: 80,
  quote: 200,
  languages: 10,
  language: 50,
  locations: 5,
  location: 120,
  maxYears: 60,
  education: 5,
  experience: 8,
  responsibilities: 10,
  keywords: 15,
} as const;

// Control and format characters never belong in extracted text.
const cleanText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value), "Remove special characters.");

const skillSchema = z.strictObject({
  name: cleanText(REQUIREMENT_LIMITS.skillName),
  // Text copied from the job description; grounding checks it really appears there.
  quote: cleanText(REQUIREMENT_LIMITS.quote),
});

/** A sentence of the posting copied word for word; grounding checks it really appears there. */
const quotedSchema = z.strictObject({ quote: cleanText(REQUIREMENT_LIMITS.quote) });
const quotedRequirementSchema = z.strictObject({
  quote: cleanText(REQUIREMENT_LIMITS.quote),
  /** False only when the posting marks it as preferred, a plus or nice to have. */
  required: z.boolean(),
});

/**
 * What the model is asked to return, and the only shape accepted from it. Strict: unknown
 * keys are rejected. "Not stated" is `null` or `[]`, never a guess. It contains no candidate
 * data and no free-form prose.
 */
export const jobRequirementsSchema = z.strictObject({
  schemaVersion: z.literal(REQUIREMENTS_SCHEMA_VERSION),
  requiredSkills: z.array(skillSchema).max(REQUIREMENT_LIMITS.skills),
  preferredSkills: z.array(skillSchema).max(REQUIREMENT_LIMITS.skills),
  minYearsExperience: z.number().int().min(0).max(REQUIREMENT_LIMITS.maxYears).nullable(),
  languages: z
    .array(
      z.strictObject({
        language: cleanText(REQUIREMENT_LIMITS.language),
        required: z.boolean(),
      }),
    )
    .max(REQUIREMENT_LIMITS.languages),
  workMode: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  locations: z.array(cleanText(REQUIREMENT_LIMITS.location)).max(REQUIREMENT_LIMITS.locations),
  /** Degrees, diplomas and certifications the posting asks for. */
  education: z.array(quotedRequirementSchema).max(REQUIREMENT_LIMITS.education),
  /** Experience the posting asks for beyond skills and years ("experience with payment systems"). */
  experience: z.array(quotedRequirementSchema).max(REQUIREMENT_LIMITS.experience),
  /** What the person in the role will do. */
  responsibilities: z.array(quotedSchema).max(REQUIREMENT_LIMITS.responsibilities),
});

export type JobRequirements = z.output<typeof jobRequirementsSchema>;
export type WorkMode = NonNullable<JobRequirements["workMode"]>;

/** A requirement skill after grounding and normalization. */
export type GroundedSkill = {
  /** Canonical key from the dictionary, or the normalized name when `mapped` is false. */
  key: string;
  name: string;
  /** False when the name is not in the dictionary: shown, but not comparable yet. */
  mapped: boolean;
  quote: string;
};

export type QuotedRequirement = { quote: string; required: boolean };
/** A dictionary skill the job text names, and how often (computed in code, not by a model). */
export type Keyword = { key: string; name: string; count: number };

export type GroundedRequirements = {
  /** 1 for results stored before the version 2 fields existed. */
  schemaVersion: 1 | typeof REQUIREMENTS_SCHEMA_VERSION;
  dictionaryVersion: string;
  requiredSkills: GroundedSkill[];
  preferredSkills: GroundedSkill[];
  minYearsExperience: number | null;
  languages: { language: string; required: boolean }[];
  workMode: WorkMode | null;
  locations: string[];
  /** Items the model claimed that the job text does not support. They are removed, not kept. */
  droppedUngrounded: number;
  /** Absent on version 1 results. */
  education?: QuotedRequirement[];
  experience?: QuotedRequirement[];
  responsibilities?: { quote: string }[];
  keywords?: Keyword[];
};

const groundedSkillSchema = z.strictObject({
  key: z.string().min(1).max(REQUIREMENT_LIMITS.skillName),
  name: cleanText(REQUIREMENT_LIMITS.skillName),
  mapped: z.boolean(),
  quote: cleanText(REQUIREMENT_LIMITS.quote),
});

/**
 * The shape stored in `job_analysis.requirements`. The worker validates a result against it
 * before saving, and reading validates again, so a damaged or hand-edited row is refused
 * instead of being scored.
 */
export const groundedRequirementsSchema = z.strictObject({
  schemaVersion: z.union([z.literal(1), z.literal(REQUIREMENTS_SCHEMA_VERSION)]),
  dictionaryVersion: z.string().min(1).max(50),
  requiredSkills: z.array(groundedSkillSchema).max(REQUIREMENT_LIMITS.skills),
  preferredSkills: z.array(groundedSkillSchema).max(REQUIREMENT_LIMITS.skills),
  minYearsExperience: z.number().int().min(0).max(REQUIREMENT_LIMITS.maxYears).nullable(),
  languages: z
    .array(
      z.strictObject({
        language: cleanText(REQUIREMENT_LIMITS.language),
        required: z.boolean(),
      }),
    )
    .max(REQUIREMENT_LIMITS.languages),
  workMode: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  locations: z.array(cleanText(REQUIREMENT_LIMITS.location)).max(REQUIREMENT_LIMITS.locations),
  droppedUngrounded: z.number().int().min(0),
  education: z.array(quotedRequirementSchema).max(REQUIREMENT_LIMITS.education).optional(),
  experience: z.array(quotedRequirementSchema).max(REQUIREMENT_LIMITS.experience).optional(),
  responsibilities: z.array(quotedSchema).max(REQUIREMENT_LIMITS.responsibilities).optional(),
  keywords: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(REQUIREMENT_LIMITS.skillName),
        name: cleanText(REQUIREMENT_LIMITS.skillName),
        count: z.number().int().min(1).max(10_000),
      }),
    )
    .max(REQUIREMENT_LIMITS.keywords)
    .optional(),
});
