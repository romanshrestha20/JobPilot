import { z } from "zod";
import type { DraftQueue } from "./ports";

/** The queue this module uses (docs/decisions/0001-pg-boss.md). */
export const DRAFT_QUEUE_NAME = "job-drafts.generate";

/**
 * The queue payload: ids only, never profile data, job text or draft content. It is not proof of
 * ownership; the worker re-reads the row by both ids. Strict, so a field added by mistake makes
 * the send fail instead of travelling to the queue.
 */
export const draftPayloadSchema = z.strictObject({
  draftId: z.uuid(),
  userId: z.string().min(1).max(200),
});
export type DraftPayload = z.infer<typeof draftPayloadSchema>;

export interface QueueSender {
  send(name: string, payload: object, options: { singletonKey: string }): Promise<void>;
}

export function createDraftQueue(sender: QueueSender): DraftQueue {
  return {
    async enqueue(payload) {
      const parsed = draftPayloadSchema.parse(payload);
      await sender.send(DRAFT_QUEUE_NAME, parsed, { singletonKey: parsed.draftId });
    },
  };
}
