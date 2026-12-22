CREATE TABLE "ai_consent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"policy_version" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_consent_purpose_allowed" CHECK ("ai_consent"."purpose" IN ('extract_cv_profile', 'draft_cv_tailoring', 'draft_cover_letter', 'onboarding_conversation')),
	CONSTRAINT "ai_consent_provider_allowed" CHECK ("ai_consent"."provider" IN ('gemini', 'groq', 'ollama')),
	CONSTRAINT "ai_consent_policy_version_length" CHECK (char_length("ai_consent"."policy_version") BETWEEN 1 AND 80),
	CONSTRAINT "ai_consent_dates_consistent" CHECK ("ai_consent"."revoked_at" IS NULL OR "ai_consent"."revoked_at" >= "ai_consent"."granted_at")
);
--> statement-breakpoint
ALTER TABLE "ai_consent" ADD CONSTRAINT "ai_consent_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_consent_user_purpose_unique" ON "ai_consent" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "ai_consent_user_provider_idx" ON "ai_consent" USING btree ("user_id","provider");