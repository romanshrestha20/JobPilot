-- Applied as drizzle/0027_provider_snapshots.sql after isolated rehearsal and local backup.
-- Purpose: make queued job-analysis routing immutable and allow Groq persistence.
-- Existing rows remain valid because the new request columns are nullable.

ALTER TABLE "job_analysis"
  ADD COLUMN "requested_task" text,
  ADD COLUMN "requested_model" text,
  ADD COLUMN "requested_data_classification" text,
  ADD COLUMN "requested_policy_version" text;

ALTER TABLE "job_analysis"
  DROP CONSTRAINT "job_analysis_requested_provider_allowed",
  DROP CONSTRAINT "job_analysis_provider_allowed",
  ADD CONSTRAINT "job_analysis_requested_provider_allowed"
    CHECK ("requested_provider" IS NULL OR "requested_provider" IN ('ollama', 'gemini', 'groq', 'demo')),
  ADD CONSTRAINT "job_analysis_provider_allowed"
    CHECK ("provider" IS NULL OR "provider" IN ('ollama', 'gemini', 'groq', 'demo'));

ALTER TABLE "job_analysis"
  ADD CONSTRAINT "job_analysis_requested_task_allowed"
    CHECK ("requested_task" IS NULL OR "requested_task" = 'extract_job_requirements'),
  ADD CONSTRAINT "job_analysis_requested_data_classification_allowed"
    CHECK ("requested_data_classification" IS NULL OR "requested_data_classification" = 'public_job'),
  ADD CONSTRAINT "job_analysis_requested_model_length"
    CHECK ("requested_model" IS NULL OR char_length("requested_model") BETWEEN 1 AND 200),
  ADD CONSTRAINT "job_analysis_requested_policy_version_length"
    CHECK ("requested_policy_version" IS NULL OR char_length("requested_policy_version") BETWEEN 1 AND 50);

-- Historical rows and existing queued rows remain readable and recoverable. A later migration may
-- require these request columns for newly created rows after application backfill verification.

-- Rollback before application cutover:
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_policy_version_length";
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_model_length";
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_data_classification_allowed";
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_task_allowed";
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_requested_provider_allowed";
-- ALTER TABLE "job_analysis" DROP CONSTRAINT "job_analysis_provider_allowed";
-- ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_requested_provider_allowed"
--   CHECK ("requested_provider" IS NULL OR "requested_provider" IN ('ollama', 'gemini', 'demo'));
-- ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_provider_allowed"
--   CHECK ("provider" IS NULL OR "provider" IN ('ollama', 'gemini', 'demo'));
-- ALTER TABLE "job_analysis" DROP COLUMN "requested_policy_version", "requested_data_classification",
--   "requested_model", "requested_task";
