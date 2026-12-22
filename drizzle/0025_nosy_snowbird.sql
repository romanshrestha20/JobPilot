CREATE TABLE "account_deletion_tombstone" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"email_hash" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone NOT NULL,
	"original_created_at" timestamp NOT NULL,
	CONSTRAINT "account_deletion_tombstone_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deletion_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deletion_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deletion_purge_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "account_deletion_tombstone_purged_at_idx" ON "account_deletion_tombstone" USING btree ("purged_at");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_deletion_status_allowed" CHECK ("user"."deletion_status" IN ('active', 'pending'));--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_deletion_dates_consistent" CHECK (("user"."deletion_status" = 'active' AND "user"."deletion_requested_at" IS NULL AND "user"."deletion_purge_at" IS NULL) OR ("user"."deletion_status" = 'pending' AND "user"."deletion_requested_at" IS NOT NULL AND "user"."deletion_purge_at" IS NOT NULL));