import { z } from "zod";

/** The queue this module uses (ADR 0001). */
export const CV_QUEUE_NAME = "cv-import.process";

/**
 * Ids only (ADR 0005): never a file, text or name. Strict, so a field added by mistake makes the
 * send fail instead of travelling to the queue.
 */
export const cvPayloadSchema = z.strictObject({
  documentId: z.uuid(),
  userId: z.string().min(1).max(200),
});
export type CvPayload = z.infer<typeof cvPayloadSchema>;

export interface CvQueue {
  enqueue(payload: CvPayload): Promise<void>;
}

export interface QueueSender {
  send(
    name: string,
    payload: object,
    options: { singletonKey: string; startAfter?: Date },
  ): Promise<void>;
}

export function createCvQueue(sender: QueueSender): CvQueue {
  return {
    async enqueue(payload) {
      const parsed = cvPayloadSchema.parse(payload);
      await sender.send(CV_QUEUE_NAME, parsed, { singletonKey: parsed.documentId });
    },
  };
}
