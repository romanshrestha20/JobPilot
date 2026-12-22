import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "@/lib/schema";

export const onboardingSession = pgTable(
  "onboarding_session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    method: text("method").notNull(),
    currentSection: text("current_section").notNull().default("personal"),
    privacyConsentAt: timestamp("privacy_consent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("onboarding_session_user_status_idx").on(table.userId, table.status),
    check(
      "onboarding_session_status_allowed",
      sql`${table.status} IN ('active', 'paused', 'skipped', 'completed', 'deleted')`,
    ),
    check("onboarding_session_method_allowed", sql`${table.method} IN ('manual', 'ai', 'hybrid')`),
  ],
);

export const onboardingMessage = pgTable(
  "onboarding_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => onboardingSession.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    sequence: integer("sequence").notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("onboarding_message_session_sequence_unique").on(table.sessionId, table.sequence),
    index("onboarding_message_user_session_idx").on(table.userId, table.sessionId),
    check("onboarding_message_role_allowed", sql`${table.role} IN ('user', 'assistant')`),
  ],
);

export const onboardingTurn = pgTable(
  "onboarding_turn",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => onboardingSession.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    userMessageId: uuid("user_message_id")
      .notNull()
      .references(() => onboardingMessage.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    failureCode: text("failure_code"),
    provider: text("provider"),
    model: text("model"),
    requestedTask: text("requested_task"),
    dataClassification: text("data_classification"),
    policyVersion: text("policy_version"),
    processingStartedAt: timestamp("processing_started_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [check("onboarding_turn_attempts_nonnegative", sql`${table.attempts} >= 0`)],
);

export const onboardingSuggestion = pgTable(
  "onboarding_suggestion",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => onboardingSession.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    operation: text("operation").notNull(),
    value: text("value").notNull(),
    evidence: text("evidence").notNull(),
    identityKey: text("identity_key").notNull(),
    baseRevision: bigint("base_revision", { mode: "bigint" }).notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("onboarding_suggestion_user_session_status_idx").on(
      table.userId,
      table.sessionId,
      table.status,
    ),
    check("onboarding_suggestion_revision_nonnegative", sql`${table.baseRevision} >= 0`),
  ],
);
