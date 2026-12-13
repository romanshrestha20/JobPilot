import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "@/lib/schema";
import { DATE_RANGE } from "./dates";
import { INTERVIEW_KINDS, INTERVIEW_OUTCOMES, TRACKING_LIMITS } from "./tracking/validation";
import { JOB_LIMITS, JOB_STATUSES } from "./validation";

// Keep in sync with JOB_LIMITS in validation.ts (the CHECK constraints are the last line of defence).
export const jobPosting = pgTable(
  "job_posting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Ownership: every posting belongs to exactly one user and is removed with them.
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    sourceUrl: text("source_url"),
    // The owner's own grouping of jobs, free text.
    category: text("category"),
    description: text("description").notNull(),
    // Current application status. Existing and new rows start as "saved".
    status: text("status").notNull().default("saved"),
    // Application dates (calendar days, no time). `applied_on` is set when the job first moves to
    // "applied"; both can be edited by the owner.
    appliedOn: date("applied_on", { mode: "string" }),
    followUpOn: date("follow_up_on", { mode: "string" }),
    // The employer's application deadline, a calendar day the owner entered.
    deadlineOn: date("deadline_on", { mode: "string" }),
    // Set only when the job was filled from an approved source API and the import was verified
    // on save (ADR 0018). Manual jobs leave both null.
    importSource: text("import_source"),
    importedAt: timestamp("imported_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Target of job_analysis's composite foreign key (job_id, user_id), so an analysis can
    // never point at another user's posting. Redundant with the primary key as a uniqueness
    // rule; PostgreSQL needs it to reference the pair.
    unique("job_posting_id_user_id_unique").on(table.id, table.userId),
    // Serves "my jobs, newest first" without scanning other users' rows.
    index("job_posting_user_id_created_at_idx").on(table.userId, table.createdAt.desc()),
    // `[^[:space:]]` = at least one non-whitespace character (btrim only strips spaces, not
    // tabs or newlines, so a newline-only value would otherwise pass).
    check(
      "job_posting_title_length",
      sql`${table.title} ~ '[^[:space:]]' AND char_length(${table.title}) <= 200`,
    ),
    check(
      "job_posting_company_length",
      sql`${table.company} ~ '[^[:space:]]' AND char_length(${table.company}) <= 200`,
    ),
    check(
      "job_posting_description_length",
      sql`${table.description} ~ '[^[:space:]]' AND char_length(${table.description}) <= 20000`,
    ),
    check(
      "job_posting_location_length",
      sql`${table.location} IS NULL OR (${table.location} ~ '[^[:space:]]' AND char_length(${table.location}) <= 200)`,
    ),
    check(
      "job_posting_status_allowed",
      sql`${table.status} IN (${sql.join(
        JOB_STATUSES.map((status) => sql.raw(`'${status}'`)),
        sql.raw(", "),
      )})`,
    ),
    // Serves the "follow-up due" filter without scanning jobs that have no follow-up date.
    index("job_posting_user_id_follow_up_on_idx")
      .on(table.userId, table.followUpOn)
      .where(sql`${table.followUpOn} IS NOT NULL`),
    check(
      "job_posting_applied_on_range",
      sql`${table.appliedOn} IS NULL OR ${table.appliedOn} BETWEEN ${sql.raw(`'${DATE_RANGE.min}'`)} AND ${sql.raw(`'${DATE_RANGE.max}'`)}`,
    ),
    check(
      "job_posting_follow_up_on_range",
      sql`${table.followUpOn} IS NULL OR ${table.followUpOn} BETWEEN ${sql.raw(`'${DATE_RANGE.min}'`)} AND ${sql.raw(`'${DATE_RANGE.max}'`)}`,
    ),
    check(
      "job_posting_category_length",
      sql`${table.category} IS NULL OR (${table.category} ~ '[^[:space:]]' AND char_length(${table.category}) <= ${sql.raw(String(JOB_LIMITS.category))})`,
    ),
    check(
      "job_posting_deadline_on_range",
      sql`${table.deadlineOn} IS NULL OR ${table.deadlineOn} BETWEEN ${sql.raw(`'${DATE_RANGE.min}'`)} AND ${sql.raw(`'${DATE_RANGE.max}'`)}`,
    ),
    // Serves the "closing soon" filter without scanning jobs that have no deadline.
    index("job_posting_user_id_deadline_on_idx")
      .on(table.userId, table.deadlineOn)
      .where(sql`${table.deadlineOn} IS NOT NULL`),
    check(
      "job_posting_import_provenance",
      sql`(${table.importSource} IS NULL) = (${table.importedAt} IS NULL) AND (${table.importSource} IS NULL OR ${table.importSource} IN ('greenhouse', 'lever', 'arbeitnow', 'remotive'))`,
    ),
    check(
      "job_posting_source_url_http",
      sql`${table.sourceUrl} IS NULL OR (char_length(${table.sourceUrl}) <= 2048 AND ${table.sourceUrl} ~* '^https?://')`,
    ),
  ],
);

/** A named, owner-scoped set of saved-job filters. */
export const savedJobSearch = pgTable(
  "saved_job_search",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    query: text("query"),
    status: text("status"),
    followUp: text("follow_up"),
    deadline: text("deadline"),
    company: text("company"),
    location: text("location"),
    category: text("category"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("saved_job_search_user_id_idx").on(table.userId),
    unique("saved_job_search_user_name_unique").on(table.userId, table.name),
    check(
      "saved_job_search_name_valid",
      sql`${table.name} ~ '[^[:space:]]' AND char_length(${table.name}) <= 80`,
    ),
    check(
      "saved_job_search_status_valid",
      sql`${table.status} IS NULL OR ${table.status} IN ('saved', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn')`,
    ),
    check(
      "saved_job_search_follow_up_valid",
      sql`${table.followUp} IS NULL OR ${table.followUp} = 'due'`,
    ),
    check(
      "saved_job_search_deadline_valid",
      sql`${table.deadline} IS NULL OR ${table.deadline} = 'soon'`,
    ),
  ],
);

/** User-defined labels for organizing saved jobs. */
export const jobTag = pgTable(
  "job_tag",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.jobId, table.label] }),
    foreignKey({
      name: "job_tag_job_id_user_id_fk",
      columns: [table.jobId, table.userId],
      foreignColumns: [jobPosting.id, jobPosting.userId],
    }).onDelete("cascade"),
    index("job_tag_user_id_idx").on(table.userId),
    check(
      "job_tag_label_valid",
      sql`${table.label} ~ '[^[:space:]]' AND char_length(${table.label}) BETWEEN 1 AND 60`,
    ),
  ],
);

const statusList = sql.join(
  JOB_STATUSES.map((status) => sql.raw(`'${status}'`)),
  sql.raw(", "),
);

/**
 * A free-text note on one application. Ownership is enforced in SQL: the composite foreign key
 * ties the note to a posting of the same user, so a note can never be attached to someone else's
 * job, and deleting the job (or the user) deletes its notes.
 */
export const applicationNote = pgTable(
  "application_note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "application_note_job_id_user_id_fk",
      columns: [table.jobId, table.userId],
      foreignColumns: [jobPosting.id, jobPosting.userId],
    }).onDelete("cascade"),
    index("application_note_job_id_created_at_idx").on(table.jobId, table.createdAt.desc()),
    check(
      "application_note_body_length",
      sql`${table.body} ~ '[^[:space:]]' AND char_length(${table.body}) <= ${sql.raw(String(TRACKING_LIMITS.noteBody))}`,
    ),
  ],
);

/**
 * One change of a job's status, written in the same transaction as the change itself. Append-only
 * history; same ownership rule as notes.
 */
export const applicationEvent = pgTable(
  "application_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fromStatus: text("from_status").notNull(),
    toStatus: text("to_status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "application_event_job_id_user_id_fk",
      columns: [table.jobId, table.userId],
      foreignColumns: [jobPosting.id, jobPosting.userId],
    }).onDelete("cascade"),
    index("application_event_job_id_created_at_idx").on(table.jobId, table.createdAt.desc()),
    check(
      "application_event_statuses_allowed",
      sql`${table.fromStatus} IN (${statusList}) AND ${table.toStatus} IN (${statusList})`,
    ),
    check("application_event_status_changed", sql`${table.fromStatus} <> ${table.toStatus}`),
  ],
);

const literalList = (values: readonly string[]) =>
  sql.join(
    values.map((value) => sql.raw(`'${value}'`)),
    sql.raw(", "),
  );

/**
 * One interview round of an application, with that round's result. A record alongside the job
 * status, which stays one of the six statuses. Same ownership rule as notes: the composite
 * foreign key ties it to a posting of the same user and deletes it with the job or the user.
 */
export const applicationInterview = pgTable(
  "application_interview",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    scheduledOn: date("scheduled_on", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    outcome: text("outcome").notNull().default("pending"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "application_interview_job_id_user_id_fk",
      columns: [table.jobId, table.userId],
      foreignColumns: [jobPosting.id, jobPosting.userId],
    }).onDelete("cascade"),
    index("application_interview_job_id_scheduled_on_idx").on(table.jobId, table.scheduledOn),
    check(
      "application_interview_scheduled_on_range",
      sql`${table.scheduledOn} BETWEEN ${sql.raw(`'${DATE_RANGE.min}'`)} AND ${sql.raw(`'${DATE_RANGE.max}'`)}`,
    ),
    check(
      "application_interview_kind_allowed",
      sql`${table.kind} IN (${literalList(INTERVIEW_KINDS)})`,
    ),
    check(
      "application_interview_outcome_allowed",
      sql`${table.outcome} IN (${literalList(INTERVIEW_OUTCOMES)})`,
    ),
    check(
      "application_interview_notes_length",
      sql`${table.notes} IS NULL OR (${table.notes} ~ '[^[:space:]]' AND char_length(${table.notes}) <= ${sql.raw(String(TRACKING_LIMITS.interviewNotes))})`,
    ),
  ],
);
