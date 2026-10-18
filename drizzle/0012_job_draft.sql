CREATE TABLE "job_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"job_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_code" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"source_analysis_id" uuid,
	"input_hash" text,
	"prompt_version" text,
	"provider" text,
	"model" text,
	"content" jsonb,
	"dropped_unsupported" integer DEFAULT 0 NOT NULL,
	"edited_text" text,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_draft_kind_allowed" CHECK ("job_draft"."kind" IN ('cv_tailoring', 'cover_letter')),
	CONSTRAINT "job_draft_status_allowed" CHECK ("job_draft"."status" IN ('pending', 'processing', 'completed', 'failed')),
	CONSTRAINT "job_draft_failure_code_allowed" CHECK ("job_draft"."failure_code" IS NULL OR "job_draft"."failure_code" IN ('provider_unavailable', 'model_unavailable', 'timeout', 'invalid_output', 'too_long', 'local_only_required', 'insufficient_profile', 'needs_analysis', 'job_missing', 'enqueue_failed', 'retries_exhausted')),
	CONSTRAINT "job_draft_provider_allowed" CHECK ("job_draft"."provider" IS NULL OR "job_draft"."provider" IN ('ollama')),
	CONSTRAINT "job_draft_failure_code_iff_failed" CHECK (("job_draft"."status" = 'failed') = ("job_draft"."failure_code" IS NOT NULL)),
	CONSTRAINT "job_draft_content_iff_completed" CHECK (("job_draft"."status" = 'completed') = ("job_draft"."content" IS NOT NULL)),
	CONSTRAINT "job_draft_completed_has_provenance" CHECK ("job_draft"."status" <> 'completed' OR ("job_draft"."input_hash" IS NOT NULL AND "job_draft"."prompt_version" IS NOT NULL AND "job_draft"."provider" IS NOT NULL AND "job_draft"."model" IS NOT NULL AND "job_draft"."source_analysis_id" IS NOT NULL AND "job_draft"."completed_at" IS NOT NULL)),
	CONSTRAINT "job_draft_input_hash_format" CHECK ("job_draft"."input_hash" IS NULL OR "job_draft"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "job_draft_content_object" CHECK ("job_draft"."content" IS NULL OR (jsonb_typeof("job_draft"."content") = 'object' AND pg_column_size("job_draft"."content") <= 100000)),
	CONSTRAINT "job_draft_edited_text" CHECK ("job_draft"."edited_text" IS NULL OR ("job_draft"."status" = 'completed' AND char_length("job_draft"."edited_text") BETWEEN 1 AND 12000)),
	CONSTRAINT "job_draft_text_lengths" CHECK (("job_draft"."prompt_version" IS NULL OR char_length("job_draft"."prompt_version") BETWEEN 1 AND 50) AND ("job_draft"."model" IS NULL OR char_length("job_draft"."model") BETWEEN 1 AND 200)),
	CONSTRAINT "job_draft_counters_non_negative" CHECK ("job_draft"."attempts" >= 0 AND "job_draft"."dropped_unsupported" >= 0)
);
--> statement-breakpoint
ALTER TABLE "job_draft" ADD CONSTRAINT "job_draft_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_draft" ADD CONSTRAINT "job_draft_job_id_user_id_fk" FOREIGN KEY ("job_id","user_id") REFERENCES "public"."job_posting"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_draft_one_active_per_job_kind" ON "job_draft" USING btree ("job_id","kind") WHERE "job_draft"."status" IN ('pending', 'processing');--> statement-breakpoint
CREATE INDEX "job_draft_user_id_job_id_kind_created_at_idx" ON "job_draft" USING btree ("user_id","job_id","kind","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_draft_user_id_created_at_idx" ON "job_draft" USING btree ("user_id","created_at" DESC NULLS LAST);