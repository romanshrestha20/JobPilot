CREATE TABLE "onboarding_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"sequence" integer NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_message_session_sequence_unique" UNIQUE("session_id","sequence"),
	CONSTRAINT "onboarding_message_role_allowed" CHECK ("onboarding_message"."role" IN ('user', 'assistant'))
);
--> statement-breakpoint
CREATE TABLE "onboarding_session" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"method" text NOT NULL,
	"current_section" text DEFAULT 'personal' NOT NULL,
	"privacy_consent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "onboarding_session_status_allowed" CHECK ("onboarding_session"."status" IN ('active', 'paused', 'skipped', 'completed', 'deleted')),
	CONSTRAINT "onboarding_session_method_allowed" CHECK ("onboarding_session"."method" IN ('manual', 'ai', 'hybrid'))
);
--> statement-breakpoint
CREATE TABLE "onboarding_suggestion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"session_id" uuid NOT NULL,
	"target" text NOT NULL,
	"operation" text NOT NULL,
	"value" text NOT NULL,
	"evidence" text NOT NULL,
	"identity_key" text NOT NULL,
	"base_revision" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_suggestion_revision_nonnegative" CHECK ("onboarding_suggestion"."base_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "onboarding_turn" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"user_message_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "candidate_achievement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"achieved_month" date,
	"experience_id" uuid,
	"project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "candidate_certification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"issuer" text,
	"issued_month" date,
	"expires_month" date,
	"credential_url" text,
	"credential_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "candidate_contact" (
	"user_id" text PRIMARY KEY NOT NULL,
	"phone" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_contact_visibility_allowed" CHECK ("candidate_contact"."visibility" IN ('private', 'application'))
);
--> statement-breakpoint
CREATE TABLE "candidate_preference" (
	"user_id" text PRIMARY KEY NOT NULL,
	"preferred_job_titles" text[] DEFAULT '{}'::text[] NOT NULL,
	"preferred_industries" text[] DEFAULT '{}'::text[] NOT NULL,
	"employment_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"preferred_locations" text[] DEFAULT '{}'::text[] NOT NULL,
	"availability" text,
	"notice_period_days" integer,
	"available_from" date,
	"salary_min" integer,
	"salary_max" integer,
	"salary_currency" text,
	"salary_period" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "candidate_professional_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "candidate_profile" ADD COLUMN "revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "onboarding_message" ADD CONSTRAINT "onboarding_message_session_id_onboarding_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."onboarding_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_message" ADD CONSTRAINT "onboarding_message_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_session" ADD CONSTRAINT "onboarding_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_suggestion" ADD CONSTRAINT "onboarding_suggestion_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_suggestion" ADD CONSTRAINT "onboarding_suggestion_session_id_onboarding_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."onboarding_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD CONSTRAINT "onboarding_turn_session_id_onboarding_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."onboarding_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD CONSTRAINT "onboarding_turn_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_turn" ADD CONSTRAINT "onboarding_turn_user_message_id_onboarding_message_id_fk" FOREIGN KEY ("user_message_id") REFERENCES "public"."onboarding_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_achievement" ADD CONSTRAINT "candidate_achievement_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_certification" ADD CONSTRAINT "candidate_certification_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_contact" ADD CONSTRAINT "candidate_contact_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_preference" ADD CONSTRAINT "candidate_preference_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_professional_link" ADD CONSTRAINT "candidate_professional_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "onboarding_message_user_session_idx" ON "onboarding_message" USING btree ("user_id","session_id");--> statement-breakpoint
CREATE INDEX "onboarding_session_user_status_idx" ON "onboarding_session" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "onboarding_suggestion_user_session_status_idx" ON "onboarding_suggestion" USING btree ("user_id","session_id","status");--> statement-breakpoint
ALTER TABLE "candidate_profile" ADD CONSTRAINT "candidate_profile_revision_nonnegative" CHECK ("candidate_profile"."revision" >= 0);