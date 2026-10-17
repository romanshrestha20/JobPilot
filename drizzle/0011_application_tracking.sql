CREATE TABLE "application_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_event_statuses_allowed" CHECK ("application_event"."from_status" IN ('saved', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn') AND "application_event"."to_status" IN ('saved', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn')),
	CONSTRAINT "application_event_status_changed" CHECK ("application_event"."from_status" <> "application_event"."to_status")
);
--> statement-breakpoint
CREATE TABLE "application_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_note_body_length" CHECK ("application_note"."body" ~ '[^[:space:]]' AND char_length("application_note"."body") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "job_posting" ADD COLUMN "applied_on" date;--> statement-breakpoint
ALTER TABLE "job_posting" ADD COLUMN "follow_up_on" date;--> statement-breakpoint
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_job_id_user_id_fk" FOREIGN KEY ("job_id","user_id") REFERENCES "public"."job_posting"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_note" ADD CONSTRAINT "application_note_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_note" ADD CONSTRAINT "application_note_job_id_user_id_fk" FOREIGN KEY ("job_id","user_id") REFERENCES "public"."job_posting"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_event_job_id_created_at_idx" ON "application_event" USING btree ("job_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "application_note_job_id_created_at_idx" ON "application_note" USING btree ("job_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_posting_user_id_follow_up_on_idx" ON "job_posting" USING btree ("user_id","follow_up_on") WHERE "job_posting"."follow_up_on" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "job_posting" ADD CONSTRAINT "job_posting_applied_on_range" CHECK ("job_posting"."applied_on" IS NULL OR "job_posting"."applied_on" BETWEEN '2000-01-01' AND '2100-12-31');--> statement-breakpoint
ALTER TABLE "job_posting" ADD CONSTRAINT "job_posting_follow_up_on_range" CHECK ("job_posting"."follow_up_on" IS NULL OR "job_posting"."follow_up_on" BETWEEN '2000-01-01' AND '2100-12-31');