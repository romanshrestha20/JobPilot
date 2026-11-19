ALTER TABLE "job_posting" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "job_posting" ADD COLUMN "deadline_on" date;--> statement-breakpoint
CREATE INDEX "job_posting_user_id_deadline_on_idx" ON "job_posting" USING btree ("user_id","deadline_on") WHERE "job_posting"."deadline_on" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "job_posting" ADD CONSTRAINT "job_posting_category_length" CHECK ("job_posting"."category" IS NULL OR ("job_posting"."category" ~ '[^[:space:]]' AND char_length("job_posting"."category") <= 60));--> statement-breakpoint
ALTER TABLE "job_posting" ADD CONSTRAINT "job_posting_deadline_on_range" CHECK ("job_posting"."deadline_on" IS NULL OR "job_posting"."deadline_on" BETWEEN '2000-01-01' AND '2100-12-31');