import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { guardRepository } from "@/lib/db-error";
import { jobTag, savedJobSearch } from "./schema";
import { JOB_STATUSES } from "./validation";

export const savedSearchInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  query: z.string().trim().max(200).nullable(),
  status: z.enum(JOB_STATUSES).nullable(),
  followUp: z.literal("due").nullable(),
  deadline: z.literal("soon").nullable(),
  company: z.string().trim().max(200).nullable(),
  location: z.string().trim().max(200).nullable(),
  category: z.string().trim().max(200).nullable(),
});

export type SavedSearchInput = z.output<typeof savedSearchInputSchema>;
export type SavedSearchDto = typeof savedJobSearch.$inferSelect;

const repository = guardRepository({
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
      .values({ userId, jobId, label: label.trim() })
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

export const listMySavedSearches = (user: { id: string }) => repository.list(user.id);
export const createMySavedSearch = (user: { id: string }, input: SavedSearchInput) =>
  repository.create(user.id, input);
export const removeMySavedSearch = (user: { id: string }, id: string) =>
  repository.remove(user.id, id);
export const addMyJobTag = (user: { id: string }, jobId: string, label: string) =>
  repository.addTag(user.id, jobId, label);
export const removeMyJobTag = (user: { id: string }, jobId: string, label: string) =>
  repository.removeTag(user.id, jobId, label);
export const listMyJobTags = (user: { id: string }, jobId: string) =>
  repository.listTags(user.id, jobId);
