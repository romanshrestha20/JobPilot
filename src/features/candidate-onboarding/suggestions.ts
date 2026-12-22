import { z } from "zod";
import { evidenceSchema } from "./evidence";
import {
  achievementInputSchema,
  certificationInputSchema,
  contactInputSchema,
  preferenceInputSchema,
  professionalLinkInputSchema,
} from "./profile-contracts";

export const SUGGESTION_STATUSES = [
  "pending",
  "accepted",
  "edited",
  "applied",
  "rejected",
  "stale",
  "expired",
] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export const SUGGESTION_DECISIONS = ["accept", "edit", "reject"] as const;
export type SuggestionDecision = (typeof SUGGESTION_DECISIONS)[number];

const suggestionBase = {
  id: z.uuid(),
  userId: z.string().min(1),
  sessionId: z.uuid(),
  evidence: evidenceSchema,
  identityKey: z.string().trim().min(1).max(240),
  baseRevision: z.bigint().nonnegative(),
};

export const suggestionSchema = z.discriminatedUnion("target", [
  z.strictObject({
    ...suggestionBase,
    target: z.literal("contact"),
    operation: z.enum(["add", "update"]),
    value: contactInputSchema,
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("preference"),
    operation: z.enum(["add", "update"]),
    value: preferenceInputSchema,
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("certification"),
    operation: z.literal("add"),
    value: certificationInputSchema,
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("achievement"),
    operation: z.literal("add"),
    value: achievementInputSchema,
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("professional_link"),
    operation: z.literal("add"),
    value: professionalLinkInputSchema,
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("profile"),
    operation: z.enum(["add", "update"]),
    value: z.strictObject({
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
    }),
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("skill"),
    operation: z.literal("add"),
    value: z.strictObject({
      name: z.string().trim().min(1).max(80),
      level: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable().optional(),
      yearsOfExperience: z.number().int().min(0).max(60).nullable().optional(),
      evidence: z.string().trim().min(1).max(500).nullable().optional(),
    }),
    status: z.enum(SUGGESTION_STATUSES),
  }),
  z.strictObject({
    ...suggestionBase,
    target: z.literal("experience"),
    operation: z.literal("add"),
    value: z.strictObject({
      kind: z.enum(["job", "internship", "volunteer"]),
      title: z.string().trim().min(1).max(120),
      organisation: z.string().trim().min(1).max(120),
      startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      endMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      description: z.string().trim().min(1).max(1_000).nullable(),
    }),
    status: z.enum(SUGGESTION_STATUSES),
  }),
]);
export type ProfileSuggestion = z.infer<typeof suggestionSchema>;

export const suggestionDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("accept") }),
  z.strictObject({
    decision: z.literal("edit"),
    editedValue: z.unknown(),
  }),
  z.strictObject({ decision: z.literal("reject") }),
]);

const validTransitions: Record<SuggestionStatus, readonly SuggestionStatus[]> = {
  pending: ["accepted", "edited", "rejected", "stale", "expired"],
  accepted: ["applied", "stale"],
  edited: ["applied", "stale"],
  applied: [],
  rejected: [],
  stale: ["pending", "rejected"],
  expired: [],
};

export function canTransitionSuggestion(from: SuggestionStatus, to: SuggestionStatus): boolean {
  return validTransitions[from].includes(to);
}

export function assertSuggestionTransition(from: SuggestionStatus, to: SuggestionStatus): void {
  if (!canTransitionSuggestion(from, to)) {
    throw new Error("invalid_profile_suggestion_transition");
  }
}
