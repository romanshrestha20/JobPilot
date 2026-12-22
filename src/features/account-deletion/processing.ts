import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { StorageProvider } from "@/lib/storage/types";
import { createAccountDeletionQueue } from "./queue";
import { createAccountDeletionRepository } from "./repository";

export function createAccountDeletionWorker(deps: {
  db: PostgresJsDatabase;
  storage: StorageProvider | null;
  sender: Parameters<typeof createAccountDeletionQueue>[0];
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  const repository = createAccountDeletionRepository(deps.db);
  const queue = createAccountDeletionQueue(deps.sender);
  return {
    processor: {
      async process(payload: unknown) {
        const { userId } = queue.parse(payload);
        const purged = await repository.purge(userId, now(), deps.storage);
        return { kind: purged ? "purged" : "not_due" };
      },
    },
    recovery: {
      async recover() {
        const due = await repository.findDue(50, now());
        for (const { userId } of due) await queue.send(userId);
        return due.length;
      },
    },
  };
}
