import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Non-login audit record retained after the user's operational data is purged. */
export const accountDeletionTombstone = pgTable(
  "account_deletion_tombstone",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull().unique(),
    emailHash: text("email_hash").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
    purgedAt: timestamp("purged_at", { withTimezone: true }).notNull(),
    originalCreatedAt: timestamp("original_created_at").notNull(),
  },
  (table) => [index("account_deletion_tombstone_purged_at_idx").on(table.purgedAt)],
);
