import { and, eq, gt, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { AuditEventName, AuditProvider } from "./audit-events";
import { guardRepository } from "./db-error";
import { auditEvent } from "./schema";

export type AuditDetails = { provider?: AuditProvider; subjectId?: string };

/**
 * Writes and counts `audit_event` rows. Only a fixed event name, a provider label and an opaque
 * id (a document or job id) are stored; the types leave no room for content.
 */
export interface AuditRepository {
  record(userId: string, event: AuditEventName, details?: AuditDetails): Promise<void>;
  /** How many `event` rows the user has newer than `since` (bounded by the index, not a scan). */
  countSince(userId: string, event: AuditEventName, since: Date): Promise<number>;
}

export function createAuditRepository(db: PostgresJsDatabase): AuditRepository {
  return guardRepository({
    async record(userId, event, details = {}) {
      await db.insert(auditEvent).values({
        userId,
        event,
        provider: details.provider ?? null,
        subjectId: details.subjectId ?? null,
      });
    },

    async countSince(userId, event, since) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.userId, userId),
            eq(auditEvent.event, event),
            gt(auditEvent.createdAt, since),
          ),
        );
      return count;
    },
  });
}
