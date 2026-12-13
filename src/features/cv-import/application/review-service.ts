import { z } from "zod";
import type { AuditRepository } from "@/lib/audit";
import type { StorageProvider } from "@/lib/storage/types";
import type { Proposal } from "../domain/proposal";
import type { CvDocumentRepository } from "../repository";
import { type CvDocumentDto, readProposal, toCvDocumentDto } from "./dto";

const idSchema = z.uuid();

export type ReviewDeps = {
  repository: CvDocumentRepository;
  storage: StorageProvider | null;
  audit: Pick<AuditRepository, "record">;
};

export type DeleteResult =
  { ok: true } | { ok: false; reason: "not_found" | "storage_unavailable" };

/**
 * The owner's view of their uploaded CVs: list, read the suggestions of one, record the review,
 * delete. A malformed, missing and someone else's id are the same `not_found`. Applying the
 * suggestions to the profile is not done here: the route action passes the accepted items to the
 * candidate-profile use cases, so this module never writes profile data.
 */
export function createCvReviewService({ repository, storage, audit }: ReviewDeps) {
  return {
    async listMyCvDocuments(user: { id: string }): Promise<CvDocumentDto[]> {
      return (await repository.listForUser(user.id, 10)).map(toCvDocumentDto);
    },

    /** A ready, not yet reviewed document with its suggestions, or null. */
    async getMyCvSuggestions(
      user: { id: string },
      id: string,
    ): Promise<{ document: CvDocumentDto; proposal: Proposal } | null> {
      if (!idSchema.safeParse(id).success) return null;
      const row = await repository.findForUser(user.id, id);
      if (!row || row.status !== "ready" || row.reviewedAt) return null;
      const proposal = readProposal(row);
      return proposal ? { document: toCvDocumentDto(row), proposal } : null;
    },

    /**
     * Records the review once. False when the document is not awaiting review. For "applied" call
     * this before writing to the profile, then `settleMyCvApply` with what was added.
     */
    async markMyCvReviewed(
      user: { id: string },
      id: string,
      outcome: "applied" | "dismissed",
    ): Promise<boolean> {
      if (!idSchema.safeParse(id).success) return false;
      return (await repository.markReviewed(user.id, id, outcome)) !== null;
    },

    /**
     * Ends an apply claimed with `markMyCvReviewed(…, "applied")`: audited when something was
     * added, released when nothing was, so the suggestions are offered again for correction.
     */
    async settleMyCvApply(user: { id: string }, id: string, added: number): Promise<void> {
      if (!idSchema.safeParse(id).success) return;
      if (added > 0) await audit.record(user.id, "cv.applied", { subjectId: id });
      else await repository.reopenReview(user.id, id);
    },

    /**
     * Deletes the stored file first, then the row with its text and suggestions. If the file
     * cannot be deleted nothing else is, so the user can simply try again; there is never a row
     * gone with its file left behind.
     */
    async deleteMyCv(user: { id: string }, id: string): Promise<DeleteResult> {
      if (!idSchema.safeParse(id).success) return { ok: false, reason: "not_found" };
      const row = await repository.findForUser(user.id, id);
      if (!row) return { ok: false, reason: "not_found" };
      if (row.storageKey !== null) {
        if (!storage) return { ok: false, reason: "storage_unavailable" };
        try {
          await storage.delete(row.storageKey);
        } catch {
          return { ok: false, reason: "storage_unavailable" };
        }
      }
      if (!(await repository.delete(user.id, id))) return { ok: false, reason: "not_found" };
      await audit.record(user.id, "cv.deleted", { subjectId: id });
      return { ok: true };
    },
  };
}
