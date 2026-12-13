// Shared schema — tables go here or in src/features/*/schema.ts
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { AUDIT_EVENTS, AUDIT_PROVIDERS } from "./audit-events";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

/**
 * Better Auth's database-backed rate-limit counters (`rateLimit.storage: "database"`), shared by
 * every application instance. Better Auth checks its tables against this schema: every model
 * needs an `id`, and the adapter looks up and increments rows by the unique `key` (with
 * `count` and `lastRequest`, a time in milliseconds). Do not rename these properties.
 * Rows hold a client address and a path, never credentials. Expired rows are deleted by Better
 * Auth when a window rolls over.
 */
export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/**
 * Security-relevant actions of one user (ADR 0016 to 0018): account linking, CV upload and its
 * lifecycle, job imports. Rows hold a fixed event name, an optional provider label and an opaque
 * id, never content, e-mail addresses, file names or tokens. Removed with the user.
 */
export const auditEvent = pgTable(
  "audit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    provider: text("provider"),
    subjectId: uuid("subject_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Serves the per-user rate limits counted from this table (job imports).
    index("audit_event_user_id_event_created_at_idx").on(
      table.userId,
      table.event,
      table.createdAt.desc(),
    ),
    check(
      "audit_event_event_allowed",
      sql`${table.event} IN (${sql.join(
        AUDIT_EVENTS.map((event) => sql.raw(`'${event}'`)),
        sql.raw(", "),
      )})`,
    ),
    check(
      "audit_event_provider_allowed",
      sql`${table.provider} IS NULL OR ${table.provider} IN (${sql.join(
        AUDIT_PROVIDERS.map((provider) => sql.raw(`'${provider}'`)),
        sql.raw(", "),
      )})`,
    ),
  ],
);
