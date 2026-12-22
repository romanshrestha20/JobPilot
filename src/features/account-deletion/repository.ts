import { createHash } from "node:crypto";
import { and, eq, lte } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { cvDocument } from "@/features/cv-import/schema";
import { guardRepository } from "@/lib/db-error";
import { session, user } from "@/lib/schema";
import type { StorageProvider } from "@/lib/storage/types";
import { purgeAtOf } from "./domain";
import { accountDeletionTombstone } from "./schema";

export type DeletionState = {
  status: "active" | "pending";
  requestedAt: Date | null;
  purgeAt: Date | null;
};

export function createAccountDeletionRepository(db: PostgresJsDatabase) {
  const stateOf = (row: {
    status: string;
    requestedAt: Date | null;
    purgeAt: Date | null;
  }): DeletionState => ({
    status: row.status === "pending" ? "pending" : "active",
    requestedAt: row.requestedAt,
    purgeAt: row.purgeAt,
  });

  return guardRepository({
    async request(userId: string, now: Date): Promise<DeletionState | null> {
      // The repository is only called with a server-created Date. The fallback keeps malformed
      // internal calls inside the guarded database boundary rather than throwing raw TypeErrors.
      const requestTime = now instanceof Date ? now : new Date();
      const purgeAt = purgeAtOf(requestTime);
      return db.transaction(async (tx) => {
        const [updated] = await tx
          .update(user)
          .set({
            deletionStatus: "pending",
            deletionRequestedAt: requestTime,
            deletionPurgeAt: purgeAt,
            updatedAt: requestTime,
          })
          .where(and(eq(user.id, userId), eq(user.deletionStatus, "active")))
          .returning({
            status: user.deletionStatus,
            requestedAt: user.deletionRequestedAt,
            purgeAt: user.deletionPurgeAt,
          });
        if (!updated) {
          const [current] = await tx
            .select({
              status: user.deletionStatus,
              requestedAt: user.deletionRequestedAt,
              purgeAt: user.deletionPurgeAt,
            })
            .from(user)
            .where(eq(user.id, userId))
            .limit(1);
          return current ? stateOf(current) : null;
        }
        await tx.delete(session).where(eq(session.userId, userId));
        return stateOf(updated);
      });
    },

    async findDue(limit: number, now: Date) {
      return db
        .select({ userId: user.id })
        .from(user)
        .where(and(eq(user.deletionStatus, "pending"), lte(user.deletionPurgeAt, now)))
        .limit(limit);
    },

    async purge(userId: string, now: Date, storage: StorageProvider | null) {
      const [candidate] = await db
        .select({
          email: user.email,
          createdAt: user.createdAt,
          requestedAt: user.deletionRequestedAt,
          purgeAt: user.deletionPurgeAt,
        })
        .from(user)
        .where(
          and(
            eq(user.id, userId),
            eq(user.deletionStatus, "pending"),
            lte(user.deletionPurgeAt, now),
          ),
        )
        .limit(1);
      const requestedAt = candidate?.requestedAt;
      const purgeAt = candidate?.purgeAt;
      if (!candidate || !requestedAt || !purgeAt) return false;

      const files = await db
        .select({ storageKey: cvDocument.storageKey })
        .from(cvDocument)
        .where(eq(cvDocument.userId, userId));
      for (const file of files) {
        if (file.storageKey) {
          if (!storage) throw new Error("Storage is not configured.");
          await storage.delete(file.storageKey);
        }
      }

      const emailHash = createHash("sha256").update(candidate.email).digest("hex");
      await db.transaction(async (tx) => {
        const [stillPending] = await tx
          .select({ id: user.id })
          .from(user)
          .where(
            and(
              eq(user.id, userId),
              eq(user.deletionStatus, "pending"),
              lte(user.deletionPurgeAt, now),
            ),
          )
          .limit(1);
        if (!stillPending) return;
        await tx
          .insert(accountDeletionTombstone)
          .values({
            userId,
            emailHash,
            requestedAt,
            purgedAt: now,
            originalCreatedAt: candidate.createdAt,
          })
          .onConflictDoNothing({ target: accountDeletionTombstone.userId });
        await tx.delete(user).where(eq(user.id, userId));
      });
      return true;
    },
  });
}
