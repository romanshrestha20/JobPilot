import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
// The one cross-module import in this module, and only for the composite foreign key below.
import { jobPosting } from "@/features/job-intake/schema";
import { user } from "@/lib/schema";
import {
  ACTIVE_STATUSES,
  DRAFT_KINDS,
  DRAFT_PROVIDERS,
  DRAFT_STATUSES,
  EDITED_TEXT_MAX,
  FAILURE_CODES,
} from "./domain/draft-state";

const literals = (values: readonly string[]) =>
  sql.join(
    values.map((value) => sql.raw(`'${value}'`)),
    sql.raw(", "),
  );

/**
 * One run that writes a CV-tailoring or cover-letter draft for one job (docs/ai-architecture.md,
 * "Job drafts"). Runs are append-only: a new request inserts a new row, and the newest completed
 * row of a kind is the current draft. No prompt, no candidate fact and no provider text is
 * stored: `content` holds only the validated, grounded draft the user asked for, and
 * `input_hash` is a fingerprint of what it was written from (for the out-of-date check).
 */
export const jobDraft = pgTable(
  "job_draft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    failureCode: text("failure_code"),
    attempts: integer("attempts").notNull().default(0),
    // The completed analysis whose requirements the draft was written against (provenance).
    sourceAnalysisId: uuid("source_analysis_id"),
    inputHash: text("input_hash"),
    promptVersion: text("prompt_version"),
    provider: text("provider"),
    model: text("model"),
    requestedTask: text("requested_task"),
    dataClassification: text("data_classification"),
    policyVersion: text("policy_version"),
    content: jsonb("content"),
    droppedUnsupported: integer("dropped_unsupported").notNull().default(0),
    // The user's own edit of the generated text; the generated draft stays in `content`.
    editedText: text("edited_text"),
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Ownership in SQL: the draft and its job belong to the same user. Deleting the job (or the
    // user) deletes its drafts.
    foreignKey({
      name: "job_draft_job_id_user_id_fk",
      columns: [table.jobId, table.userId],
      foreignColumns: [jobPosting.id, jobPosting.userId],
    }).onDelete("cascade"),
    // One active run per job and kind; concurrent requests lose at the database.
    uniqueIndex("job_draft_one_active_per_job_kind")
      .on(table.jobId, table.kind)
      .where(sql`${table.status} IN (${literals(ACTIVE_STATUSES)})`),
    index("job_draft_user_id_job_id_kind_created_at_idx").on(
      table.userId,
      table.jobId,
      table.kind,
      table.createdAt.desc(),
    ),
    // Serves the daily per-user quota count.
    index("job_draft_user_id_created_at_idx").on(table.userId, table.createdAt.desc()),
    check("job_draft_kind_allowed", sql`${table.kind} IN (${literals(DRAFT_KINDS)})`),
    check("job_draft_status_allowed", sql`${table.status} IN (${literals(DRAFT_STATUSES)})`),
    check(
      "job_draft_failure_code_allowed",
      sql`${table.failureCode} IS NULL OR ${table.failureCode} IN (${literals(FAILURE_CODES)})`,
    ),
    // Candidate-data providers are restricted to the explicitly selected adapters.
    check(
      "job_draft_provider_allowed",
      sql`${table.provider} IS NULL OR ${table.provider} IN (${literals(DRAFT_PROVIDERS)})`,
    ),
    check(
      "job_draft_data_classification_allowed",
      sql`${table.dataClassification} IS NULL OR ${table.dataClassification} = 'candidate_data'`,
    ),
    check(
      "job_draft_snapshot_task_allowed",
      sql`${table.requestedTask} IS NULL OR ${table.requestedTask} IN ('draft_cv_tailoring', 'draft_cover_letter')`,
    ),
    check(
      "job_draft_failure_code_iff_failed",
      sql`(${table.status} = 'failed') = (${table.failureCode} IS NOT NULL)`,
    ),
    check(
      "job_draft_content_iff_completed",
      sql`(${table.status} = 'completed') = (${table.content} IS NOT NULL)`,
    ),
    check(
      "job_draft_completed_has_provenance",
      sql`${table.status} <> 'completed' OR (${table.inputHash} IS NOT NULL AND ${table.promptVersion} IS NOT NULL AND ${table.provider} IS NOT NULL AND ${table.model} IS NOT NULL AND ${table.sourceAnalysisId} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`,
    ),
    check(
      "job_draft_input_hash_format",
      sql`${table.inputHash} IS NULL OR ${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "job_draft_content_object",
      sql`${table.content} IS NULL OR (jsonb_typeof(${table.content}) = 'object' AND pg_column_size(${table.content}) <= 100000)`,
    ),
    check(
      "job_draft_edited_text",
      sql`${table.editedText} IS NULL OR (${table.status} = 'completed' AND char_length(${table.editedText}) BETWEEN 1 AND ${sql.raw(String(EDITED_TEXT_MAX))})`,
    ),
    check(
      "job_draft_text_lengths",
      sql`(${table.promptVersion} IS NULL OR char_length(${table.promptVersion}) BETWEEN 1 AND 50) AND (${table.model} IS NULL OR char_length(${table.model}) BETWEEN 1 AND 200)`,
    ),
    check(
      "job_draft_counters_non_negative",
      sql`${table.attempts} >= 0 AND ${table.droppedUnsupported} >= 0`,
    ),
  ],
);
