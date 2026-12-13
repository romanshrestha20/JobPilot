import { and, asc, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import { jobTag, savedJobSearch } from "./schema";
import type { SavedSearchInput } from "./saved-search";

export type SavedSearchDto = typeof savedJobSearch.$inferSelect;

export function createSavedSearchRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async list(userId: string): Promise<SavedSearchDto[]> {
      return db
        .select()
        .from(savedJobSearch)
        .where(eq(savedJobSearch.userId, userId))
        .orderBy(asc(savedJobSearch.name));
    },
    async create(userId: string, input: SavedSearchInput) {
      const [row] = await db
        .insert(savedJobSearch)
        .values({ userId, ...input })
        .returning();
      return row;
    },
    async remove(userId: string, id: string) {
      const deleted = await db
        .delete(savedJobSearch)
        .where(and(eq(savedJobSearch.id, id), eq(savedJobSearch.userId, userId)))
        .returning({ id: savedJobSearch.id });
      return deleted.length > 0;
    },
    async addTag(userId: string, jobId: string, label: string) {
      const [row] = await db
        .insert(jobTag)
        .values({ userId, jobId, label: typeof label === "string" ? label.trim() : String(label) })
        .onConflictDoNothing()
        .returning();
      return row ?? null;
    },
    async removeTag(userId: string, jobId: string, label: string) {
      const rows = await db
        .delete(jobTag)
        .where(and(eq(jobTag.userId, userId), eq(jobTag.jobId, jobId), eq(jobTag.label, label)))
        .returning({ jobId: jobTag.jobId });
      return rows.length > 0;
    },
    async listTags(userId: string, jobId: string) {
      return db
        .select({ label: jobTag.label })
        .from(jobTag)
        .where(and(eq(jobTag.userId, userId), eq(jobTag.jobId, jobId)))
        .orderBy(asc(jobTag.label));
    },
  });
}
