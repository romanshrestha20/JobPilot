import { z } from "zod";
import {
  achievementInputSchema,
  certificationInputSchema,
  contactInputSchema,
  preferenceInputSchema,
  professionalLinkInputSchema,
} from "./profile-contracts";
import { evidenceSchema } from "./evidence";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const factEvidence = { evidence: evidenceSchema };

const skillValueSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  level: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable().optional(),
  yearsOfExperience: z.number().int().min(0).max(60).nullable().optional(),
  evidence: z.string().trim().min(1).max(500).nullable().optional(),
});
const experienceValueSchema = z.strictObject({
  kind: z.enum(["job", "internship", "volunteer"]),
  title: z.string().trim().min(1).max(120),
  organisation: z.string().trim().min(1).max(120),
  startMonth: month.nullable(),
  endMonth: month.nullable(),
  description: z.string().trim().min(1).max(1_000).nullable(),
});
const educationValueSchema = z.strictObject({
  institution: z.string().trim().min(1).max(120),
  qualification: z.string().trim().min(1).max(120).nullable(),
  fieldOfStudy: z.string().trim().min(1).max(120).nullable(),
  startMonth: month.nullable(),
  endMonth: month.nullable(),
});
const projectValueSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  contribution: z.string().trim().min(1).max(500).nullable(),
  description: z.string().trim().min(1).max(1_000).nullable(),
  url: z.string().url().nullable(),
});

export const onboardingFactSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...factEvidence,
    kind: z.literal("profile_text"),
    field: z.enum(["headline", "summary", "location"]),
    value: z.string().trim().min(1).max(2_000),
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("profile_number"),
    field: z.literal("yearsOfExperience"),
    value: z.number().int().min(0).max(60),
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("profile_list"),
    field: z.enum(["languages", "workModes"]),
    value: z.array(z.string().trim().min(1).max(120)).max(20),
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("skill"),
    value: skillValueSchema,
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("experience"),
    value: experienceValueSchema,
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("education"),
    value: educationValueSchema,
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("project"),
    value: projectValueSchema,
  }),
  z.strictObject({ ...factEvidence, kind: z.literal("contact"), value: contactInputSchema }),
  z.strictObject({ ...factEvidence, kind: z.literal("preference"), value: preferenceInputSchema }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("certification"),
    value: certificationInputSchema,
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("achievement"),
    value: achievementInputSchema,
  }),
  z.strictObject({
    ...factEvidence,
    kind: z.literal("professional_link"),
    value: professionalLinkInputSchema,
  }),
]);
export type OnboardingFact = z.infer<typeof onboardingFactSchema>;

const suggestionProposalSchema = z.discriminatedUnion("target", [
  z.strictObject({
    target: z.literal("profile"),
    operation: z.enum(["add", "update"]),
    field: z.enum([
      "headline",
      "summary",
      "location",
      "yearsOfExperience",
      "languages",
      "workModes",
    ]),
    value: z.union([
      z.string().trim().min(1).max(2_000),
      z.number().int().min(0).max(60),
      z.array(z.string().trim().min(1).max(120)).max(20),
    ]),
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("skill"),
    operation: z.literal("add"),
    value: skillValueSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("experience"),
    operation: z.literal("add"),
    value: experienceValueSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("education"),
    operation: z.literal("add"),
    value: educationValueSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("project"),
    operation: z.literal("add"),
    value: projectValueSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("contact"),
    operation: z.enum(["add", "update"]),
    value: contactInputSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("preference"),
    operation: z.enum(["add", "update"]),
    value: preferenceInputSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("certification"),
    operation: z.literal("add"),
    value: certificationInputSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("achievement"),
    operation: z.literal("add"),
    value: achievementInputSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
  z.strictObject({
    target: z.literal("professional_link"),
    operation: z.literal("add"),
    value: professionalLinkInputSchema,
    evidenceFactIndexes: z.array(z.number().int().min(0)).max(10),
  }),
]);
export type SuggestionProposal = z.infer<typeof suggestionProposalSchema>;

const responseCommon = {
  facts: z.array(onboardingFactSchema).max(20),
  suggestions: z.array(suggestionProposalSchema).max(20),
  clarificationQuestions: z.array(z.string().trim().min(1).max(240)).max(3),
};

export const onboardingResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("answer"),
    ...responseCommon,
    nextAction: z.enum(["continue", "review"]),
  }),
  z.strictObject({
    kind: z.literal("clarification"),
    facts: z.array(onboardingFactSchema).max(20),
    suggestions: z.array(suggestionProposalSchema).max(20),
    clarificationQuestions: z.array(z.string().trim().min(1).max(240)).min(1).max(3),
    nextAction: z.literal("ask"),
  }),
  z.strictObject({
    kind: z.literal("review"),
    ...responseCommon,
    nextAction: z.literal("review"),
  }),
  z.strictObject({
    kind: z.literal("completion"),
    ...responseCommon,
    clarificationQuestions: z.array(z.string().trim().min(1).max(240)).max(0),
    nextAction: z.literal("complete"),
  }),
]);
export type OnboardingResponse = z.infer<typeof onboardingResponseSchema>;
