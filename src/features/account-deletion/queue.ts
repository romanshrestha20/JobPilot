import { z } from "zod";
import type { QueueSender } from "@/features/cv-import/application/cv-queue";
import { ACCOUNT_DELETION_QUEUE_NAME } from "./domain";

const payloadSchema = z.object({ userId: z.string().min(1) });

export function createAccountDeletionQueue(sender: QueueSender) {
  return {
    send(userId: string, startAfter?: Date) {
      return sender.send(
        ACCOUNT_DELETION_QUEUE_NAME,
        { userId },
        { singletonKey: `account-deletion:${userId}`, ...(startAfter ? { startAfter } : {}) },
      );
    },
    parse(payload: unknown) {
      return payloadSchema.parse(payload);
    },
  };
}
