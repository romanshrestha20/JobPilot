ALTER TABLE "onboarding_turn" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD COLUMN "processing_started_at" timestamp with time zone;