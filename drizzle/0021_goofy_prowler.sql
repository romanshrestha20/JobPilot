CREATE TABLE "job_tag" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_tag_job_id_label_pk" PRIMARY KEY("job_id","label"),
	CONSTRAINT "job_tag_label_valid" CHECK ("job_tag"."label" ~ '[^[:space:]]' AND char_length("job_tag"."label") BETWEEN 1 AND 60)
);
--> statement-breakpoint
CREATE TABLE "saved_job_search" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"query" text,
	"status" text,
	"follow_up" text,
	"deadline" text,
	"company" text,
	"location" text,
	"category" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_job_search_user_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "saved_job_search_name_valid" CHECK ("saved_job_search"."name" ~ '[^[:space:]]' AND char_length("saved_job_search"."name") <= 80),
	CONSTRAINT "saved_job_search_status_valid" CHECK ("saved_job_search"."status" IS NULL OR "saved_job_search"."status" IN ('saved', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn')),
	CONSTRAINT "saved_job_search_follow_up_valid" CHECK ("saved_job_search"."follow_up" IS NULL OR "saved_job_search"."follow_up" = 'due'),
	CONSTRAINT "saved_job_search_deadline_valid" CHECK ("saved_job_search"."deadline" IS NULL OR "saved_job_search"."deadline" = 'soon')
);
--> statement-breakpoint
ALTER TABLE "job_tag" ADD CONSTRAINT "job_tag_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_tag" ADD CONSTRAINT "job_tag_job_id_user_id_fk" FOREIGN KEY ("job_id","user_id") REFERENCES "public"."job_posting"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_job_search" ADD CONSTRAINT "saved_job_search_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_tag_user_id_idx" ON "job_tag" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "saved_job_search_user_id_idx" ON "saved_job_search" USING btree ("user_id");