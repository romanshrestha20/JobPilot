import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  isNotNull,
  notInArray,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { applicationEvent, jobPosting } from "./schema";
import type { JobInput, JobStatus } from "./validation";
import { guardRepository } from "@/lib/db-error";

export type JobRecord = typeof jobPosting.$inferSelect;
export type JobSummaryRecord = Pick<
  JobRecord,
  | "id"
  | "title"
  | "company"
  | "location"
  | "sourceUrl"
  | "category"
  | "status"
  | "appliedOn"
  | "followUpOn"
  | "deadlineOn"
  | "importSource"
  | "importedAt"
  | "createdAt"
>;

/** What a possible duplicate is compared on, and what the warning shows. */
export type DuplicateCandidateRecord = Pick<
  JobRecord,
  "id" | "title" | "company" | "sourceUrl" | "status" | "createdAt"
>;

/** The fields the list can be grouped by. */
export const FACET_FIELDS = ["company", "location", "category"] as const;
export type FacetField = (typeof FACET_FIELDS)[number];
/** One value of a facet: as the owner last wrote it, and how many jobs have it. */
export type FacetValue = { value: string; count: number };

/** Values listed per facet, most used first. */
export const FACET_LIMIT = 50;
/** Rows compared in code when looking for duplicates (newest first). */
export const DUPLICATE_SCAN_LIMIT = 200;
/** Days ahead the "closing soon" filter looks, today included. */
export const DEADLINE_SOON_DAYS = 14;

/** Narrowing of the job list. Every field is optional and they combine with AND. */
export type JobListFilter = {
  status?: JobStatus;
  /** "due": a follow-up date today (UTC) or earlier, on a job that is not rejected or withdrawn. */
  followUp?: "due";
  /** Case-insensitive text found in the title or the company. */
  query?: string;
  /** "soon": a saved job (not yet applied) whose deadline is today (UTC) or in the next days. */
  deadline?: "soon";
  /** Exact value, ignoring case and surrounding spaces. */
  company?: string;
  location?: string;
  category?: string;
};

/** Statuses that need no follow-up any more. */
const CLOSED_STATUSES: JobStatus[] = ["rejected", "withdrawn"];

/** Escapes the LIKE wildcards so a search term is matched literally. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * Persistence port. Every operation takes the owner's user id and puts it in the SQL
 * `WHERE` clause. There is deliberately no way to load or delete a job by its id alone.
 */
export interface JobRepository {
  create(
    userId: string,
    data: JobInput,
    provenance?: { source: string; importedAt: Date } | null,
  ): Promise<JobRecord>;
  /** Newest first (due follow-ups: earliest date first), bounded by `limit`/`offset`. */
  listForUser(
    userId: string,
    page: { limit: number; offset: number } & JobListFilter,
  ): Promise<JobSummaryRecord[]>;
  findForUser(userId: string, jobId: string): Promise<JobRecord | null>;
  /** Replaces the editable fields of a job owned by `userId`; null when no such row exists. */
  updateForUser(userId: string, jobId: string, data: JobInput): Promise<JobRecord | null>;
  /**
   * Sets the application status of a job owned by `userId`; null when no such row exists. A real
   * change is recorded in the status history in the same transaction (a repeat of the current
   * status records nothing), and the first move to "applied" fills in the applied date.
   */
  updateStatusForUser(userId: string, jobId: string, status: JobStatus): Promise<JobRecord | null>;
  /** True when a row owned by `userId` was deleted. */
  deleteForUser(userId: string, jobId: string): Promise<boolean>;
  /**
   * The owner's jobs that could be the same posting: a company containing `company` (already
   * normalized, see `normalizeText`), or a link on the same host. Newest first, at most
   * `DUPLICATE_SCAN_LIMIT`; the exact comparison is done in code (`duplicateReason`).
   */
  listDuplicateCandidates(
    userId: string,
    probe: { company: string; host: string | null },
  ): Promise<DuplicateCandidateRecord[]>;
  /** The owner's distinct values of each facet with their job counts, at most `FACET_LIMIT` each. */
  facetsForUser(userId: string): Promise<Record<FacetField, FacetValue[]>>;
}

/** The comparable form of a facet column in SQL: trimmed, lower case. */
const facetKey = (column: SQLWrapper) => sql`lower(btrim(${column}))`;

export function createJobRepository(db: PostgresJsDatabase): JobRepository {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async create(userId, data, provenance) {
      const [row] = await db
        .insert(jobPosting)
        .values({
          title: data.title,
          company: data.company,
          location: data.location,
          sourceUrl: data.sourceUrl,
          category: data.category,
          deadlineOn: data.deadlineOn,
          description: data.description,
          importSource: provenance?.source ?? null,
          importedAt: provenance?.importedAt ?? null,
          userId,
        })
        .returning();
      return row;
    },

    async listForUser(
      userId,
      { limit, offset, status, followUp, query, deadline, company, location, category },
    ) {
      const conditions: SQL[] = [eq(jobPosting.userId, userId)];
      if (status) conditions.push(eq(jobPosting.status, status));
      if (followUp === "due") {
        conditions.push(sql`${jobPosting.followUpOn} <= current_date`);
        conditions.push(notInArray(jobPosting.status, CLOSED_STATUSES));
      }
      if (query) {
        const pattern = `%${escapeLike(query)}%`;
        const match = or(ilike(jobPosting.title, pattern), ilike(jobPosting.company, pattern));
        if (match) conditions.push(match);
      }
      if (deadline === "soon") {
        conditions.push(
          sql`${jobPosting.deadlineOn} BETWEEN current_date AND current_date + ${DEADLINE_SOON_DAYS - 1}::integer`,
        );
        conditions.push(eq(jobPosting.status, "saved"));
      }
      const facets = { company, location, category };
      for (const field of FACET_FIELDS) {
        const value = facets[field];
        if (value) conditions.push(sql`${facetKey(jobPosting[field])} = lower(btrim(${value}))`);
      }
      return db
        .select({
          id: jobPosting.id,
          title: jobPosting.title,
          company: jobPosting.company,
          location: jobPosting.location,
          sourceUrl: jobPosting.sourceUrl,
          category: jobPosting.category,
          status: jobPosting.status,
          appliedOn: jobPosting.appliedOn,
          followUpOn: jobPosting.followUpOn,
          deadlineOn: jobPosting.deadlineOn,
          importSource: jobPosting.importSource,
          importedAt: jobPosting.importedAt,
          createdAt: jobPosting.createdAt,
        })
        .from(jobPosting)
        .where(and(...conditions))
        .orderBy(
          ...(followUp === "due"
            ? [asc(jobPosting.followUpOn), desc(jobPosting.createdAt), desc(jobPosting.id)]
            : deadline === "soon"
              ? [asc(jobPosting.deadlineOn), desc(jobPosting.createdAt), desc(jobPosting.id)]
              : [desc(jobPosting.createdAt), desc(jobPosting.id)]),
        )
        .limit(limit)
        .offset(offset);
    },

    async findForUser(userId, jobId) {
      const [row] = await db
        .select()
        .from(jobPosting)
        .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async updateForUser(userId, jobId, data) {
      // Ownership is part of the UPDATE's own WHERE clause; `userId`, `id` and `createdAt`
      // are never in the SET list, so they cannot change.
      const [row] = await db
        .update(jobPosting)
        .set({
          title: data.title,
          company: data.company,
          location: data.location,
          sourceUrl: data.sourceUrl,
          category: data.category,
          deadlineOn: data.deadlineOn,
          description: data.description,
          updatedAt: sql`now()`,
        })
        .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
        .returning();
      return row ?? null;
    },

    async updateStatusForUser(userId, jobId, status) {
      // The status change and its history row are one unit. The row is locked first, so two
      // simultaneous changes are recorded one after the other with the right "from" status.
      // Same ownership rule as every other mutation: id AND user_id in the statements themselves.
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select({ status: jobPosting.status })
          .from(jobPosting)
          .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
          .for("update");
        if (!current) return null;

        const [row] = await tx
          .update(jobPosting)
          .set({
            status,
            // Only the first move to "applied" sets the date; a date the owner chose is kept.
            ...(status === "applied"
              ? { appliedOn: sql`coalesce(${jobPosting.appliedOn}, current_date)` }
              : {}),
            updatedAt: sql`now()`,
          })
          .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
          .returning();

        if (current.status !== status) {
          await tx.insert(applicationEvent).values({
            jobId,
            userId,
            fromStatus: current.status,
            toStatus: status,
            // The time of the insert, not of the transaction's start (`now()`): changes made
            // at the same moment are recorded in the order the row lock let them through.
            createdAt: sql`clock_timestamp()`,
          });
        }
        return row ?? null;
      });
    },

    async deleteForUser(userId, jobId) {
      const deleted = await db
        .delete(jobPosting)
        .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
        .returning({ id: jobPosting.id });
      return deleted.length > 0;
    },

    async listDuplicateCandidates(userId, probe) {
      // Read defensively: the query must still be sent (and fail sanitized) on odd input.
      const company = typeof probe?.company === "string" ? probe.company : "";
      const host = typeof probe?.host === "string" ? probe.host : null;
      // A wide net in SQL (whitespace collapsed, substring); the exact test is `duplicateReason`.
      // `[[:space:]]`, not `\s`: a template literal would cook the backslash away.
      const sameCompany = sql`regexp_replace(${jobPosting.company}, '[[:space:]]+', ' ', 'g') ILIKE ${`%${escapeLike(company)}%`}`;
      const match = host
        ? or(sameCompany, ilike(jobPosting.sourceUrl, `%${escapeLike(host)}%`))
        : sameCompany;
      return db
        .select({
          id: jobPosting.id,
          title: jobPosting.title,
          company: jobPosting.company,
          sourceUrl: jobPosting.sourceUrl,
          status: jobPosting.status,
          createdAt: jobPosting.createdAt,
        })
        .from(jobPosting)
        .where(and(eq(jobPosting.userId, userId), match))
        .orderBy(desc(jobPosting.createdAt), desc(jobPosting.id))
        .limit(DUPLICATE_SCAN_LIMIT);
    },

    async facetsForUser(userId) {
      const facet = async (field: FacetField): Promise<FacetValue[]> => {
        const column = jobPosting[field];
        const key = facetKey(column);
        const rows = await db
          // The spelling of the owner's most recent job with this value.
          .select({
            value: sql<string>`(array_agg(${column} ORDER BY ${jobPosting.createdAt} DESC))[1]`,
            count: count(),
          })
          .from(jobPosting)
          .where(and(eq(jobPosting.userId, userId), isNotNull(column)))
          .groupBy(key)
          .orderBy(desc(count()), key)
          .limit(FACET_LIMIT);
        return rows.map((row) => ({ value: row.value, count: Number(row.count) }));
      };
      const [company, location, category] = await Promise.all(FACET_FIELDS.map(facet));
      return { company, location, category };
    },
  });
}
