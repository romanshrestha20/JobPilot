import type { ZodError } from "zod";
import { type DuplicateReason, duplicateReason, jobUrlHost, normalizeText } from "./duplicates";
import type { FacetField, FacetValue, JobListFilter, JobRecord, JobRepository } from "./repository";
import {
  type JobDto,
  type JobStatus,
  type JobSummaryDto,
  jobIdSchema,
  jobInputSchema,
  jobStatusInputSchema,
} from "./validation";

export const JOBS_PAGE_SIZE = 20;

/** Possible duplicates shown before saving; at most this many. */
export const DUPLICATES_SHOWN = 5;

/** An existing job that looks like the posting being saved. */
export type DuplicateJobDto = {
  id: string;
  title: string;
  company: string;
  status: JobStatus;
  createdAt: Date;
  reason: DuplicateReason;
};

export type CreateJobResult =
  | { ok: true; job: JobDto }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] }
  /** Nothing was saved: the owner already has a job that looks the same. Saving again with
   * `allowDuplicate` keeps both. */
  | { ok: false; reason: "duplicate"; duplicates: DuplicateJobDto[] };

export type JobFacets = Record<FacetField, FacetValue[]>;

/** `not_found` covers a missing job, a malformed id and a job owned by someone else alike. */
export type UpdateJobResult =
  | { ok: true; job: JobDto }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid"; errors: ZodError["issues"] };

export type UpdateJobStatusResult = UpdateJobResult;

export type JobsPage = {
  jobs: JobSummaryDto[];
  page: number;
  hasMore: boolean;
  /** The filter the list was produced with. */
  filter: JobListFilter;
};

function toDto(record: JobRecord): JobDto {
  return {
    id: record.id,
    title: record.title,
    company: record.company,
    location: record.location,
    sourceUrl: record.sourceUrl,
    category: record.category,
    description: record.description,
    status: record.status as JobStatus,
    appliedOn: record.appliedOn,
    followUpOn: record.followUpOn,
    deadlineOn: record.deadlineOn,
    importSource: (record.importSource as JobDto["importSource"]) ?? null,
    importedAt: record.importedAt ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** Pages are 1-based; anything that is not a positive integer is page 1. */
export function parsePage(value: unknown): number {
  const page = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1;
  return page >= 1 ? page : 1;
}

/**
 * Use cases for the signed-in user's own saved jobs. Callers pass the authenticated user
 * (from `requireUser`); the owner id is never taken from request input. A job that does
 * not exist and a job that belongs to someone else are indistinguishable (`null` / `false`).
 */
export function createJobService(repository: JobRepository) {
  /**
   * The owner's jobs that look like this posting (same link, or same title and company), newest
   * first. A warning only: checked before the insert, not enforced by the database.
   */
  async function findMyDuplicates(
    user: { id: string },
    job: { title: string; company: string; sourceUrl: string | null },
  ): Promise<DuplicateJobDto[]> {
    const rows = await repository.listDuplicateCandidates(user.id, {
      company: normalizeText(job.company),
      host: job.sourceUrl ? jobUrlHost(job.sourceUrl) : null,
    });
    const found: DuplicateJobDto[] = [];
    for (const row of rows) {
      const reason = duplicateReason(job, row);
      if (reason === null) continue;
      found.push({
        id: row.id,
        title: row.title,
        company: row.company,
        status: row.status as JobStatus,
        createdAt: row.createdAt,
        reason,
      });
      if (found.length >= DUPLICATES_SHOWN) break;
    }
    return found;
  }

  return {
    findMyDuplicates,
    async createMyJob(
      user: { id: string },
      input: unknown,
      options: {
        allowDuplicate?: boolean;
        /**
         * Checks the form's import proof against the validated link (ADR 0018). The job keeps
         * its import source only when this returns one; otherwise it is saved as a manual job.
         */
        verifyImport?: (sourceUrl: string | null) => { source: string; importedAt: Date } | null;
      } = {},
    ): Promise<CreateJobResult> {
      const parsed = jobInputSchema.safeParse(input);
      if (!parsed.success) return { ok: false, reason: "invalid", errors: parsed.error.issues };

      if (!options.allowDuplicate) {
        const duplicates = await findMyDuplicates(user, parsed.data);
        if (duplicates.length > 0) return { ok: false, reason: "duplicate", duplicates };
      }
      const provenance = options.verifyImport?.(parsed.data.sourceUrl) ?? null;
      const record = await repository.create(user.id, parsed.data, provenance);
      return { ok: true, job: toDto(record) };
    },

    /** Companies, locations and categories of the owner's jobs, with counts, for the list filters. */
    async listMyJobFacets(user: { id: string }): Promise<JobFacets> {
      return repository.facetsForUser(user.id);
    },

    async listMyJobs(
      user: { id: string },
      page = 1,
      filter: JobListFilter = {},
    ): Promise<JobsPage> {
      const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
      // Fetch one extra row to learn whether a next page exists without a count query.
      const rows = await repository.listForUser(user.id, {
        limit: JOBS_PAGE_SIZE + 1,
        offset: (safePage - 1) * JOBS_PAGE_SIZE,
        ...filter,
      });
      return {
        jobs: rows.slice(0, JOBS_PAGE_SIZE) as JobSummaryDto[],
        filter,
        page: safePage,
        hasMore: rows.length > JOBS_PAGE_SIZE,
      };
    },

    async getMyJob(user: { id: string }, id: string): Promise<JobDto | null> {
      if (!jobIdSchema.safeParse(id).success) return null;
      const record = await repository.findForUser(user.id, id);
      return record ? toDto(record) : null;
    },

    async updateMyJob(user: { id: string }, id: string, input: unknown): Promise<UpdateJobResult> {
      if (!jobIdSchema.safeParse(id).success) return { ok: false, reason: "not_found" };

      const parsed = jobInputSchema.safeParse(input);
      if (!parsed.success) {
        // A non-owner gets the same answer whatever they submit, so validation feedback can
        // never be used to learn whether someone else's job id exists.
        const owned = await repository.findForUser(user.id, id);
        if (!owned) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }

      const record = await repository.updateForUser(user.id, id, parsed.data);
      return record ? { ok: true, job: toDto(record) } : { ok: false, reason: "not_found" };
    },

    async updateMyJobStatus(
      user: { id: string },
      id: string,
      input: unknown,
    ): Promise<UpdateJobStatusResult> {
      if (!jobIdSchema.safeParse(id).success) return { ok: false, reason: "not_found" };

      const parsed = jobStatusInputSchema.safeParse(input);
      if (!parsed.success) {
        // As for edits: a non-owner is told "not found" whatever they submit.
        const owned = await repository.findForUser(user.id, id);
        if (!owned) return { ok: false, reason: "not_found" };
        return { ok: false, reason: "invalid", errors: parsed.error.issues };
      }

      const record = await repository.updateStatusForUser(user.id, id, parsed.data.status);
      return record ? { ok: true, job: toDto(record) } : { ok: false, reason: "not_found" };
    },

    async deleteMyJob(user: { id: string }, id: string): Promise<boolean> {
      if (!jobIdSchema.safeParse(id).success) return false;
      return repository.deleteForUser(user.id, id);
    },
  };
}

export type JobService = ReturnType<typeof createJobService>;
