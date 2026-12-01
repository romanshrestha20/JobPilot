CREATE TABLE "application_interview" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"scheduled_on" date NOT NULL,
	"kind" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_interview_scheduled_on_range" CHECK ("application_interview"."scheduled_on" BETWEEN '2000-01-01' AND '2100-12-31'),
	CONSTRAINT "application_interview_kind_allowed" CHECK ("application_interview"."kind" IN ('screening', 'technical', 'behavioural', 'assessment', 'final', 'other')),
	CONSTRAINT "application_interview_outcome_allowed" CHECK ("application_interview"."outcome" IN ('pending', 'passed', 'not_passed', 'cancelled')),
	CONSTRAINT "application_interview_notes_length" CHECK ("application_interview"."notes" IS NULL OR ("application_interview"."notes" ~ '[^[:space:]]' AND char_length("application_interview"."notes") <= 2000))
);
--> statement-breakpoint
ALTER TABLE "application_interview" ADD CONSTRAINT "application_interview_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_interview" ADD CONSTRAINT "application_interview_job_id_user_id_fk" FOREIGN KEY ("job_id","user_id") REFERENCES "public"."job_posting"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_interview_job_id_scheduled_on_idx" ON "application_interview" USING btree ("job_id","scheduled_on");