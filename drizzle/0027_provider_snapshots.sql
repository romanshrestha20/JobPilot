ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_provider_allowed";--> statement-breakpoint
ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_provider_allowed";--> statement-breakpoint
ALTER TABLE "job_analysis" ADD COLUMN "requested_task" text;--> statement-breakpoint
ALTER TABLE "job_analysis" ADD COLUMN "requested_model" text;--> statement-breakpoint
ALTER TABLE "job_analysis" ADD COLUMN "requested_data_classification" text;--> statement-breakpoint
ALTER TABLE "job_analysis" ADD COLUMN "requested_policy_version" text;--> statement-breakpoint
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_requested_task_allowed" CHECK ("job_analysis"."requested_task" IS NULL OR "job_analysis"."requested_task" = 'extract_job_requirements');--> statement-breakpoint
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_requested_data_classification_allowed" CHECK ("job_analysis"."requested_data_classification" IS NULL OR "job_analysis"."requested_data_classification" = 'public_job');--> statement-breakpoint
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_requested_snapshot_text_lengths" CHECK (("job_analysis"."requested_model" IS NULL OR char_length("job_analysis"."requested_model") BETWEEN 1 AND 200) AND ("job_analysis"."requested_policy_version" IS NULL OR char_length("job_analysis"."requested_policy_version") BETWEEN 1 AND 50));--> statement-breakpoint
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_provider_allowed" CHECK ("job_analysis"."provider" IS NULL OR "job_analysis"."provider" IN ('ollama', 'gemini', 'groq', 'demo'));--> statement-breakpoint
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_requested_provider_allowed" CHECK ("job_analysis"."requested_provider" IS NULL OR "job_analysis"."requested_provider" IN ('ollama', 'gemini', 'groq', 'demo'));