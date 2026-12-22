import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "@/lib/schema";

export const candidateProfile = pgTable(
  "candidate_profile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Ownership: exactly one profile per user, removed together with the user.
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    headline: text("headline"),
    summary: text("summary"),
    location: text("location"),
    yearsOfExperience: integer("years_of_experience"),
    languages: text("languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    workModes: text("work_modes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    revision: bigint("revision", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "candidate_profile_years_of_experience_range",
      sql`${table.yearsOfExperience} IS NULL OR ${table.yearsOfExperience} BETWEEN 0 AND 60`,
    ),
    check(
      "candidate_profile_work_modes_allowed",
      sql`${table.workModes} <@ ARRAY['remote', 'hybrid', 'onsite']::text[]`,
    ),
    check("candidate_profile_revision_nonnegative", sql`${table.revision} >= 0`),
  ],
);

export const candidateContact = pgTable(
  "candidate_contact",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    phone: text("phone"),
    visibility: text("visibility").notNull().default("private"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "candidate_contact_visibility_allowed",
      sql`${table.visibility} IN ('private', 'application')`,
    ),
  ],
);

export const candidatePreference = pgTable("candidate_preference", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  preferredJobTitles: text("preferred_job_titles")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  preferredIndustries: text("preferred_industries")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  employmentTypes: text("employment_types")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  preferredLocations: text("preferred_locations")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  availability: text("availability"),
  noticePeriodDays: integer("notice_period_days"),
  availableFrom: date("available_from"),
  salaryMin: integer("salary_min"),
  salaryMax: integer("salary_max"),
  salaryCurrency: text("salary_currency"),
  salaryPeriod: text("salary_period"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const candidateCertification = pgTable(
  "candidate_certification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    issuer: text("issuer"),
    issuedMonth: date("issued_month"),
    expiresMonth: date("expires_month"),
    credentialUrl: text("credential_url"),
    credentialId: text("credential_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("candidate_certification_user_name_issuer_unique").on(
      table.userId,
      sql`lower(btrim(${table.name}))`,
      sql`lower(btrim(coalesce(${table.issuer}, '')))`,
    ),
  ],
);

export const candidateAchievement = pgTable(
  "candidate_achievement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull(),
    achievedMonth: date("achieved_month"),
    experienceId: uuid("experience_id"),
    projectId: uuid("project_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("candidate_achievement_user_identity_unique").on(
      table.userId,
      sql`lower(btrim(${table.title}))`,
      sql`lower(btrim(${table.description}))`,
      sql`coalesce(${table.achievedMonth}, DATE '0001-01-01')`,
    ),
  ],
);

export const candidateProfessionalLink = pgTable(
  "candidate_professional_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label"),
    url: text("url").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("candidate_professional_link_user_url_unique").on(
      table.userId,
      sql`lower(btrim(${table.url}))`,
    ),
  ],
);

export const candidateSkill = pgTable(
  "candidate_skill",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Ownership: removed together with the user. Every query is scoped by this column.
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Canonical comparison key (see skills/skill-key.ts); one row per user and key.
    skillKey: text("skill_key").notNull(),
    displayName: text("display_name").notNull(),
    level: text("level"),
    yearsOfExperience: integer("years_of_experience"),
    evidence: text("evidence"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("candidate_skill_user_id_skill_key_unique").on(table.userId, table.skillKey),
    // Target of the skill links' composite foreign keys (a link cannot cross users).
    unique("candidate_skill_id_user_id_unique").on(table.id, table.userId),
    check(
      "candidate_skill_skill_key_valid",
      sql`char_length(${table.skillKey}) BETWEEN 1 AND 80 AND ${table.skillKey} = btrim(${table.skillKey})`,
    ),
    check(
      "candidate_skill_display_name_valid",
      sql`char_length(${table.displayName}) BETWEEN 1 AND 80 AND ${table.displayName} = btrim(${table.displayName})`,
    ),
    check(
      "candidate_skill_level_allowed",
      sql`${table.level} IS NULL OR ${table.level} IN ('beginner', 'intermediate', 'advanced', 'expert')`,
    ),
    check(
      "candidate_skill_years_range",
      sql`${table.yearsOfExperience} IS NULL OR ${table.yearsOfExperience} BETWEEN 0 AND 60`,
    ),
    check(
      "candidate_skill_evidence_valid",
      sql`${table.evidence} IS NULL OR (char_length(${table.evidence}) BETWEEN 1 AND 500 AND btrim(${table.evidence}) <> '')`,
    ),
  ],
);

// Shared CHECK rules for the profile entries below. They repeat the Zod limits in
// `entry-fields.ts`; the database is the last line of defence, not the first.
const requiredLine = (column: AnyPgColumn, max: number) =>
  sql`char_length(${column}) BETWEEN 1 AND ${sql.raw(String(max))} AND ${column} = btrim(${column})`;
const optionalLine = (column: AnyPgColumn, max: number) =>
  sql`${column} IS NULL OR (char_length(${column}) BETWEEN 1 AND ${sql.raw(String(max))} AND ${column} = btrim(${column}))`;
const optionalText = (column: AnyPgColumn, max: number) =>
  sql`${column} IS NULL OR (char_length(${column}) BETWEEN 1 AND ${sql.raw(String(max))} AND btrim(${column}) <> '')`;
// A month is stored as its first day, between 1950 and 2100.
const validMonth = (column: AnyPgColumn) =>
  sql`${column} IS NULL OR (extract(day from ${column}) = 1 AND ${column} BETWEEN '1950-01-01' AND '2100-12-01')`;
const monthRange = (start: AnyPgColumn, end: AnyPgColumn) =>
  sql`${end} IS NULL OR ${start} IS NULL OR ${end} >= ${start}`;

// Ownership for each entry table: removed together with the user. Every query is scoped by
// `user_id`; lists sort ongoing entries first, then by start (see ADR 0008).

export const candidateExperience = pgTable(
  "candidate_experience",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    organisation: text("organisation").notNull(),
    startMonth: date("start_month").notNull(),
    // NULL means ongoing.
    endMonth: date("end_month"),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("candidate_experience_user_id_idx").on(table.userId),
    unique("candidate_experience_id_user_id_unique").on(table.id, table.userId),
    check(
      "candidate_experience_kind_allowed",
      sql`${table.kind} IN ('job', 'internship', 'volunteer')`,
    ),
    check("candidate_experience_title_valid", requiredLine(table.title, 120)),
    check("candidate_experience_organisation_valid", requiredLine(table.organisation, 120)),
    check("candidate_experience_description_valid", optionalText(table.description, 1000)),
    check("candidate_experience_start_month_valid", validMonth(table.startMonth)),
    check("candidate_experience_end_month_valid", validMonth(table.endMonth)),
    check("candidate_experience_month_range", monthRange(table.startMonth, table.endMonth)),
  ],
);

export const candidateEducation = pgTable(
  "candidate_education",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    institution: text("institution").notNull(),
    qualification: text("qualification"),
    fieldOfStudy: text("field_of_study"),
    startMonth: date("start_month"),
    // NULL means ongoing.
    endMonth: date("end_month"),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("candidate_education_user_id_idx").on(table.userId),
    check("candidate_education_institution_valid", requiredLine(table.institution, 120)),
    check("candidate_education_qualification_valid", optionalLine(table.qualification, 120)),
    check("candidate_education_field_of_study_valid", optionalLine(table.fieldOfStudy, 120)),
    check("candidate_education_description_valid", optionalText(table.description, 500)),
    check("candidate_education_start_month_valid", validMonth(table.startMonth)),
    check("candidate_education_end_month_valid", validMonth(table.endMonth)),
    check("candidate_education_month_range", monthRange(table.startMonth, table.endMonth)),
  ],
);

export const candidateProject = pgTable(
  "candidate_project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // What the candidate did, kept apart from what the project is (ADR 0008).
    contribution: text("contribution"),
    description: text("description"),
    // Stored and shown as a link; never fetched by the server.
    url: text("url"),
    startMonth: date("start_month"),
    // NULL means ongoing.
    endMonth: date("end_month"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("candidate_project_user_id_idx").on(table.userId),
    unique("candidate_project_id_user_id_unique").on(table.id, table.userId),
    check("candidate_project_name_valid", requiredLine(table.name, 120)),
    check("candidate_project_contribution_valid", optionalText(table.contribution, 500)),
    check("candidate_project_description_valid", optionalText(table.description, 1000)),
    check(
      "candidate_project_url_valid",
      sql`${table.url} IS NULL OR (char_length(${table.url}) <= 2048 AND ${table.url} ~ '^https?://')`,
    ),
    check("candidate_project_start_month_valid", validMonth(table.startMonth)),
    check("candidate_project_end_month_valid", validMonth(table.endMonth)),
    check("candidate_project_month_range", monthRange(table.startMonth, table.endMonth)),
  ],
);

// Skill links: "I used this skill in this role / project" (ADR 0008, phase 1b). Both foreign keys
// include `user_id`, so a link can only join an entry and a skill of the same user. Removing the
// entry, the skill or the user removes the link.

export const candidateExperienceSkill = pgTable(
  "candidate_experience_skill",
  {
    experienceId: uuid("experience_id").notNull(),
    skillId: uuid("skill_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.experienceId, table.skillId] }),
    foreignKey({
      name: "candidate_experience_skill_entry_fk",
      columns: [table.experienceId, table.userId],
      foreignColumns: [candidateExperience.id, candidateExperience.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "candidate_experience_skill_skill_fk",
      columns: [table.skillId, table.userId],
      foreignColumns: [candidateSkill.id, candidateSkill.userId],
    }).onDelete("cascade"),
    index("candidate_experience_skill_skill_idx").on(table.skillId),
  ],
);

export const candidateProjectSkill = pgTable(
  "candidate_project_skill",
  {
    projectId: uuid("project_id").notNull(),
    skillId: uuid("skill_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.skillId] }),
    foreignKey({
      name: "candidate_project_skill_entry_fk",
      columns: [table.projectId, table.userId],
      foreignColumns: [candidateProject.id, candidateProject.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "candidate_project_skill_skill_fk",
      columns: [table.skillId, table.userId],
      foreignColumns: [candidateSkill.id, candidateSkill.userId],
    }).onDelete("cascade"),
    index("candidate_project_skill_skill_idx").on(table.skillId),
  ],
);

/** Provenance and the last imported snapshot for a project imported from an external portfolio. */
export const candidateProjectImport = pgTable(
  "candidate_project_import",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    source: text("source").notNull(),
    sourceId: text("source_id").notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }).notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    lastImportedFingerprint: text("last_imported_fingerprint").notNull(),
    lastImportedPayload: jsonb("last_imported_payload").notNull(),
  },
  (table) => [
    unique("candidate_project_import_user_source_unique").on(
      table.userId,
      table.source,
      table.sourceId,
    ),
    foreignKey({
      name: "candidate_project_import_project_fk",
      columns: [table.projectId, table.userId],
      foreignColumns: [candidateProject.id, candidateProject.userId],
    }).onDelete("cascade"),
    index("candidate_project_import_user_id_idx").on(table.userId),
    check("candidate_project_import_source_allowed", sql`${table.source} IN ('github')`),
    check(
      "candidate_project_import_source_id_valid",
      sql`char_length(${table.sourceId}) BETWEEN 1 AND 200`,
    ),
    check("candidate_project_import_source_url_valid", sql`${table.sourceUrl} ~ '^https://'`),
  ],
);
