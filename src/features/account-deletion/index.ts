import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { createProducerQueue } from "@/lib/queue";
import { createAccountDeletionQueue } from "./queue";
import { createAccountDeletionRepository } from "./repository";

export async function requestAccountDeletion(userId: string, now = new Date()) {
  const sender = createProducerQueue({
    connectionString: env.DATABASE_URL,
    maxConnections: 2,
    onError: () => undefined,
  });
  try {
    const repository = createAccountDeletionRepository(db);
    const queue = createAccountDeletionQueue(sender);
    const state = await repository.request(userId, now);
    if (state?.status === "pending" && state.purgeAt) await queue.send(userId, state.purgeAt);
    return state;
  } finally {
    await sender.stop();
  }
}

export {
  ACCOUNT_DELETION_QUEUE_NAME,
  ACCOUNT_DELETION_RETRY_DELAY_MAX_SECONDS,
  ACCOUNT_DELETION_RETRY_DELAY_SECONDS,
  ACCOUNT_DELETION_RETRY_LIMIT,
} from "./domain";
export { createAccountDeletionWorker } from "./processing";
