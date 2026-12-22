import { z } from "zod";
import { DEFAULT_ONBOARDING_LIMITS } from "./limits";

export const MESSAGE_ROLES = ["user", "assistant"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export const conversationMessageSchema = z.strictObject({
  id: z.uuid(),
  sessionId: z.uuid(),
  userId: z.string().min(1),
  role: z.enum(MESSAGE_ROLES),
  sequence: z.number().int().min(0),
  content: z.string().trim().min(1).max(DEFAULT_ONBOARDING_LIMITS.maxUserMessageCharacters),
  createdAt: z.date(),
});
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

/** Input boundary used before a message can enter a persisted conversation. */
export const onboardingUserMessageSchema = z
  .string()
  .trim()
  .min(1)
  .max(DEFAULT_ONBOARDING_LIMITS.maxUserMessageCharacters);

export const TURN_STATUSES = ["pending", "processing", "completed", "failed", "cancelled"] as const;
export type TurnStatus = (typeof TURN_STATUSES)[number];

export const onboardingTurnSchema = z.strictObject({
  id: z.uuid(),
  sessionId: z.uuid(),
  userId: z.string().min(1),
  userMessageId: z.uuid(),
  status: z.enum(TURN_STATUSES),
  failureCode: z.string().trim().min(1).max(64).nullable(),
  createdAt: z.date(),
  completedAt: z.date().nullable(),
});
export type OnboardingTurn = z.infer<typeof onboardingTurnSchema>;

export const DELETION_STATUSES = ["active", "deleting", "deleted"] as const;
export type DeletionStatus = (typeof DELETION_STATUSES)[number];

export const deletionRequestSchema = z.strictObject({
  sessionId: z.uuid(),
  idempotencyKey: z.string().trim().min(16).max(128),
});

export function canPersistTurn(status: DeletionStatus): boolean {
  return status === "active";
}

export function isDeletionTerminal(status: DeletionStatus): boolean {
  return status === "deleted";
}

export type ConversationDeletionPort = {
  beginDeletion(userId: string, sessionId: string, idempotencyKey: string): Promise<boolean>;
  finishDeletion(userId: string, sessionId: string): Promise<boolean>;
};
