ALTER TABLE "job_draft" DROP CONSTRAINT "job_draft_provider_allowed";--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "requested_task" text;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "data_classification" text;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "policy_version" text;--> statement-breakpoint
ALTER TABLE "cv_document" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "cv_document" ADD COLUMN "requested_task" text;--> statement-breakpoint
ALTER TABLE "cv_document" ADD COLUMN "data_classification" text;--> statement-breakpoint
ALTER TABLE "cv_document" ADD COLUMN "policy_version" text;--> statement-breakpoint
ALTER TABLE "job_draft" ADD COLUMN "requested_task" text;--> statement-breakpoint
ALTER TABLE "job_draft" ADD COLUMN "data_classification" text;--> statement-breakpoint
ALTER TABLE "job_draft" ADD COLUMN "policy_version" text;--> statement-breakpoint
ALTER TABLE "cv_document" ADD CONSTRAINT "cv_document_provider_allowed" CHECK ("cv_document"."provider" IS NULL OR "cv_document"."provider" IN ('ollama', 'gemini', 'groq'));--> statement-breakpoint
ALTER TABLE "cv_document" ADD CONSTRAINT "cv_document_snapshot_task_allowed" CHECK ("cv_document"."requested_task" IS NULL OR "cv_document"."requested_task" = 'extract_cv_profile');--> statement-breakpoint
ALTER TABLE "job_draft" ADD CONSTRAINT "job_draft_data_classification_allowed" CHECK ("job_draft"."data_classification" IS NULL OR "job_draft"."data_classification" = 'candidate_data');--> statement-breakpoint
ALTER TABLE "job_draft" ADD CONSTRAINT "job_draft_snapshot_task_allowed" CHECK ("job_draft"."requested_task" IS NULL OR "job_draft"."requested_task" IN ('draft_cv_tailoring', 'draft_cover_letter'));--> statement-breakpoint
ALTER TABLE "job_draft" ADD CONSTRAINT "job_draft_provider_allowed" CHECK ("job_draft"."provider" IS NULL OR "job_draft"."provider" IN ('ollama', 'gemini', 'groq'));