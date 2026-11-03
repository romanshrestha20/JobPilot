import { and, asc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EntryRepository } from "../entries";
import { fromStoredMonth, toStoredMonth } from "../entry-fields";
import { candidateProject } from "../schema";
import { type CandidateProjectDto, PROJECT_LIMITS, type ProjectInput } from "./validation";
import { guardRepository } from "@/lib/db-error";

export type CandidateProjectRecord = typeof candidateProject.$inferSelect;

const toColumns = (data: ProjectInput) => ({
  name: data.name,
  contribution: data.contribution,
  description: data.description,
  url: data.url,
  startMonth: toStoredMonth(data.startMonth),
  endMonth: toStoredMonth(data.endMonth),
});

export function toProjectDto(record: CandidateProjectRecord): CandidateProjectDto {
  return {
    id: record.id,
    name: record.name,
    contribution: record.contribution,
    description: record.description,
    url: record.url,
    startMonth: fromStoredMonth(record.startMonth),
    endMonth: fromStoredMonth(record.endMonth),
    updatedAt: record.updatedAt,
  };
}

type Transaction = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

/**
 * Serializes writes of one user's entries for the rest of the transaction, then counts them, so
 * two simultaneous requests cannot both pass the limit. Different users never wait for each other.
 */
async function lockAndCount(tx: Transaction, userId: string): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"candidate_project:" + userId}, 0))`,
  );
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(candidateProject)
    .where(eq(candidateProject.userId, userId));
  return count;
}

export function createProjectRepository(
  db: PostgresJsDatabase,
): EntryRepository<ProjectInput, CandidateProjectRecord> {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listByUserId(userId) {
      return (
        db
          .select()
          .from(candidateProject)
          .where(eq(candidateProject.userId, userId))
          // Ongoing first, then the most recent: the usual CV order.
          .orderBy(
            sql`${candidateProject.endMonth} desc nulls first`,
            sql`${candidateProject.startMonth} desc nulls last`,
            asc(candidateProject.id),
          )
          // Bounded: a user can never hold more than the limit.
          .limit(PROJECT_LIMITS.maxEntries)
      );
    },

    async create(userId, data) {
      return db.transaction(async (tx) => {
        const count = await lockAndCount(tx, userId);
        if (count >= PROJECT_LIMITS.maxEntries) {
          return { ok: false, reason: "limit_reached" } as const;
        }
        const [row] = await tx
          .insert(candidateProject)
          .values({ userId, ...toColumns(data) })
          .returning();
        return { ok: true, entry: row } as const;
      });
    },

    async update(userId, id, data) {
      const [row] = await db
        .update(candidateProject)
        .set({ ...toColumns(data), updatedAt: sql`now()` })
        // The owner is part of the WHERE clause: someone else's id matches nothing.
        .where(and(eq(candidateProject.id, id), eq(candidateProject.userId, userId)))
        .returning();
      return row ?? null;
    },

    async delete(userId, id) {
      const rows = await db
        .delete(candidateProject)
        .where(and(eq(candidateProject.id, id), eq(candidateProject.userId, userId)))
        .returning({ id: candidateProject.id });
      return rows.length > 0;
    },
  });
}
