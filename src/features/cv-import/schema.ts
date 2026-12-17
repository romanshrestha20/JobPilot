import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "@/lib/schema";
import { CV_ERROR_CODES, CV_LIMITS, CV_STATUSES } from "./domain/document-state";

const literals = (values: readonly string[]) =>
  sql.join(
    values.map((value) => sql.raw(`'${value}'`)),
    sql.raw(", "),
  );

/**
 * One uploaded CV and what was read from it (ADR 0017). The file itself is in private storage
 * under `storage_key`; this row holds its display name, the extracted text and the suggestions
 * until they are purged (`purge_after`). Suggestions are never profile data: the profile changes
 * only through the review, by the candidate-profile use cases.
 */
export const cvDocument = pgTable(
  "cv_document",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    failureCode: text("failure_code"),
    fileKind: text("file_kind").notNull(),
    displayName: text("display_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // Null once the stored file has been deleted (rejected, failed or purged).
    storageKey: text("storage_key"),
    extractedText: text("extracted_text"),
    proposal: jsonb("proposal"),
    promptVersion: text("prompt_version"),
    provider: text("provider"),
    model: text("model"),
    requestedTask: text("requested_task"),
    dataClassification: text("data_classification"),
    policyVersion: text("policy_version"),
    attempts: integer("attempts").notNull().default(0),
    reviewOutcome: text("review_outcome"),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    purgeAfter: timestamp("purge_after", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("cv_document_user_id_created_at_idx").on(table.userId, table.createdAt.desc()),
    // The retention sweep reads only rows that are due.
    index("cv_document_purge_after_idx")
      .on(table.purgeAfter)
      .where(sql`${table.purgeAfter} IS NOT NULL`),
    // Stale-run recovery reads only active rows.
    index("cv_document_active_updated_at_idx")
      .on(table.updatedAt)
      .where(sql`${table.status} IN ('pending', 'scanning', 'extracting')`),
    check("cv_document_status_allowed", sql`${table.status} IN (${literals(CV_STATUSES)})`),
    check(
      "cv_document_provider_allowed",
      sql`${table.provider} IS NULL OR ${table.provider} IN ('ollama', 'gemini', 'groq')`,
    ),
    check(
      "cv_document_snapshot_task_allowed",
      sql`${table.requestedTask} IS NULL OR ${table.requestedTask} = 'extract_cv_profile'`,
    ),
    check(
      "cv_document_failure_code_allowed",
      sql`${table.failureCode} IS NULL OR ${table.failureCode} IN (${literals(CV_ERROR_CODES)})`,
    ),
    check(
      "cv_document_failure_code_iff_ended",
      sql`(${table.status} IN ('rejected', 'failed')) = (${table.failureCode} IS NOT NULL)`,
    ),
    check("cv_document_file_kind_allowed", sql`${table.fileKind} IN ('pdf', 'docx')`),
    check(
      "cv_document_review_outcome_allowed",
      sql`${table.reviewOutcome} IS NULL OR (${table.status} = 'ready' AND ${table.reviewOutcome} IN ('applied', 'dismissed') AND ${table.reviewedAt} IS NOT NULL)`,
    ),
    check(
      "cv_document_proposal_only_when_ready",
      sql`${table.proposal} IS NULL OR (${table.status} = 'ready' AND jsonb_typeof(${table.proposal}) = 'object' AND pg_column_size(${table.proposal}) <= 200000)`,
    ),
    check(
      "cv_document_text_bounds",
      sql`char_length(${table.displayName}) BETWEEN 1 AND ${sql.raw(String(CV_LIMITS.fileNameMax))} AND (${table.extractedText} IS NULL OR char_length(${table.extractedText}) <= ${sql.raw(String(CV_LIMITS.maxTextChars))}) AND (${table.storageKey} IS NULL OR ${table.storageKey} ~ '^cv/[A-Za-z0-9_-]+/[0-9a-f-]{36}$')`,
    ),
    check(
      "cv_document_size_bounds",
      sql`${table.sizeBytes} BETWEEN 1 AND ${sql.raw(String(CV_LIMITS.maxBytes))} AND ${table.attempts} >= 0`,
    ),
    check(
      "cv_document_metadata_lengths",
      sql`(${table.promptVersion} IS NULL OR char_length(${table.promptVersion}) <= 50) AND (${table.model} IS NULL OR char_length(${table.model}) <= 200)`,
    ),
  ],
);
