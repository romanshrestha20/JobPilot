import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { createSavedSearchRepository } from "./saved-search-repository";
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
export type { SavedSearchDto } from "./saved-search-repository";

const repository = createSavedSearchRepository(db);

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
