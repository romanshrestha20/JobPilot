CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"event" text NOT NULL,
	"provider" text,
	"subject_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_event_event_allowed" CHECK ("audit_event"."event" IN ('auth.account_linked', 'auth.account_unlinked', 'cv.uploaded', 'cv.ready', 'cv.rejected', 'cv.applied', 'cv.dismissed', 'cv.deleted', 'cv.purged', 'job.import_fetched', 'job.imported')),
	CONSTRAINT "audit_event_provider_allowed" CHECK ("audit_event"."provider" IS NULL OR "audit_event"."provider" IN ('google', 'linkedin', 'greenhouse', 'lever'))
);
--> statement-breakpoint
CREATE TABLE "cv_document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_code" text,
	"file_kind" text NOT NULL,
	"display_name" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text,
	"extracted_text" text,
	"proposal" jsonb,
	"prompt_version" text,
	"model" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"review_outcome" text,
	"consented_at" timestamp with time zone NOT NULL,
	"ready_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cv_document_status_allowed" CHECK ("cv_document"."status" IN ('pending', 'scanning', 'extracting', 'ready', 'rejected', 'failed')),
	CONSTRAINT "cv_document_failure_code_allowed" CHECK ("cv_document"."failure_code" IS NULL OR "cv_document"."failure_code" IN ('malware_detected', 'unsupported_file', 'password_protected', 'too_many_pages', 'too_much_text', 'no_text', 'unreadable_file', 'scan_unavailable', 'storage_unavailable', 'file_missing', 'local_only_required', 'model_unavailable', 'extraction_failed', 'nothing_found', 'retries_exhausted', 'enqueue_failed')),
	CONSTRAINT "cv_document_failure_code_iff_ended" CHECK (("cv_document"."status" IN ('rejected', 'failed')) = ("cv_document"."failure_code" IS NOT NULL)),
	CONSTRAINT "cv_document_file_kind_allowed" CHECK ("cv_document"."file_kind" IN ('pdf', 'docx')),
	CONSTRAINT "cv_document_review_outcome_allowed" CHECK ("cv_document"."review_outcome" IS NULL OR ("cv_document"."status" = 'ready' AND "cv_document"."review_outcome" IN ('applied', 'dismissed') AND "cv_document"."reviewed_at" IS NOT NULL)),
	CONSTRAINT "cv_document_proposal_only_when_ready" CHECK ("cv_document"."proposal" IS NULL OR ("cv_document"."status" = 'ready' AND jsonb_typeof("cv_document"."proposal") = 'object' AND pg_column_size("cv_document"."proposal") <= 200000)),
	CONSTRAINT "cv_document_text_bounds" CHECK (char_length("cv_document"."display_name") BETWEEN 1 AND 200 AND ("cv_document"."extracted_text" IS NULL OR char_length("cv_document"."extracted_text") <= 20000) AND ("cv_document"."storage_key" IS NULL OR "cv_document"."storage_key" ~ '^cv/[A-Za-z0-9_-]+/[0-9a-f-]{36}$')),
	CONSTRAINT "cv_document_size_bounds" CHECK ("cv_document"."size_bytes" BETWEEN 1 AND 5242880 AND "cv_document"."attempts" >= 0),
	CONSTRAINT "cv_document_metadata_lengths" CHECK (("cv_document"."prompt_version" IS NULL OR char_length("cv_document"."prompt_version") <= 50) AND ("cv_document"."model" IS NULL OR char_length("cv_document"."model") <= 200))
);
--> statement-breakpoint
ALTER TABLE "job_posting" ADD COLUMN "import_source" text;--> statement-breakpoint
ALTER TABLE "job_posting" ADD COLUMN "imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cv_document" ADD CONSTRAINT "cv_document_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_event_user_id_event_created_at_idx" ON "audit_event" USING btree ("user_id","event","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "cv_document_user_id_created_at_idx" ON "cv_document" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "cv_document_purge_after_idx" ON "cv_document" USING btree ("purge_after") WHERE "cv_document"."purge_after" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cv_document_active_updated_at_idx" ON "cv_document" USING btree ("updated_at") WHERE "cv_document"."status" IN ('pending', 'scanning', 'extracting');--> statement-breakpoint
ALTER TABLE "job_posting" ADD CONSTRAINT "job_posting_import_provenance" CHECK (("job_posting"."import_source" IS NULL) = ("job_posting"."imported_at" IS NULL) AND ("job_posting"."import_source" IS NULL OR "job_posting"."import_source" IN ('greenhouse', 'lever')));