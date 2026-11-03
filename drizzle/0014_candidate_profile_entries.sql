CREATE TABLE "candidate_education" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"institution" text NOT NULL,
	"qualification" text,
	"field_of_study" text,
	"start_month" date,
	"end_month" date,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_education_institution_valid" CHECK (char_length("candidate_education"."institution") BETWEEN 1 AND 120 AND "candidate_education"."institution" = btrim("candidate_education"."institution")),
	CONSTRAINT "candidate_education_qualification_valid" CHECK ("candidate_education"."qualification" IS NULL OR (char_length("candidate_education"."qualification") BETWEEN 1 AND 120 AND "candidate_education"."qualification" = btrim("candidate_education"."qualification"))),
	CONSTRAINT "candidate_education_field_of_study_valid" CHECK ("candidate_education"."field_of_study" IS NULL OR (char_length("candidate_education"."field_of_study") BETWEEN 1 AND 120 AND "candidate_education"."field_of_study" = btrim("candidate_education"."field_of_study"))),
	CONSTRAINT "candidate_education_description_valid" CHECK ("candidate_education"."description" IS NULL OR (char_length("candidate_education"."description") BETWEEN 1 AND 500 AND btrim("candidate_education"."description") <> '')),
	CONSTRAINT "candidate_education_start_month_valid" CHECK ("candidate_education"."start_month" IS NULL OR (extract(day from "candidate_education"."start_month") = 1 AND "candidate_education"."start_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_education_end_month_valid" CHECK ("candidate_education"."end_month" IS NULL OR (extract(day from "candidate_education"."end_month") = 1 AND "candidate_education"."end_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_education_month_range" CHECK ("candidate_education"."end_month" IS NULL OR "candidate_education"."start_month" IS NULL OR "candidate_education"."end_month" >= "candidate_education"."start_month")
);
--> statement-breakpoint
CREATE TABLE "candidate_experience" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"organisation" text NOT NULL,
	"start_month" date NOT NULL,
	"end_month" date,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_experience_kind_allowed" CHECK ("candidate_experience"."kind" IN ('job', 'internship', 'volunteer')),
	CONSTRAINT "candidate_experience_title_valid" CHECK (char_length("candidate_experience"."title") BETWEEN 1 AND 120 AND "candidate_experience"."title" = btrim("candidate_experience"."title")),
	CONSTRAINT "candidate_experience_organisation_valid" CHECK (char_length("candidate_experience"."organisation") BETWEEN 1 AND 120 AND "candidate_experience"."organisation" = btrim("candidate_experience"."organisation")),
	CONSTRAINT "candidate_experience_description_valid" CHECK ("candidate_experience"."description" IS NULL OR (char_length("candidate_experience"."description") BETWEEN 1 AND 1000 AND btrim("candidate_experience"."description") <> '')),
	CONSTRAINT "candidate_experience_start_month_valid" CHECK ("candidate_experience"."start_month" IS NULL OR (extract(day from "candidate_experience"."start_month") = 1 AND "candidate_experience"."start_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_experience_end_month_valid" CHECK ("candidate_experience"."end_month" IS NULL OR (extract(day from "candidate_experience"."end_month") = 1 AND "candidate_experience"."end_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_experience_month_range" CHECK ("candidate_experience"."end_month" IS NULL OR "candidate_experience"."start_month" IS NULL OR "candidate_experience"."end_month" >= "candidate_experience"."start_month")
);
--> statement-breakpoint
CREATE TABLE "candidate_project" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"contribution" text,
	"description" text,
	"url" text,
	"start_month" date,
	"end_month" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_project_name_valid" CHECK (char_length("candidate_project"."name") BETWEEN 1 AND 120 AND "candidate_project"."name" = btrim("candidate_project"."name")),
	CONSTRAINT "candidate_project_contribution_valid" CHECK ("candidate_project"."contribution" IS NULL OR (char_length("candidate_project"."contribution") BETWEEN 1 AND 500 AND btrim("candidate_project"."contribution") <> '')),
	CONSTRAINT "candidate_project_description_valid" CHECK ("candidate_project"."description" IS NULL OR (char_length("candidate_project"."description") BETWEEN 1 AND 1000 AND btrim("candidate_project"."description") <> '')),
	CONSTRAINT "candidate_project_url_valid" CHECK ("candidate_project"."url" IS NULL OR (char_length("candidate_project"."url") <= 2048 AND "candidate_project"."url" ~ '^https?://')),
	CONSTRAINT "candidate_project_start_month_valid" CHECK ("candidate_project"."start_month" IS NULL OR (extract(day from "candidate_project"."start_month") = 1 AND "candidate_project"."start_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_project_end_month_valid" CHECK ("candidate_project"."end_month" IS NULL OR (extract(day from "candidate_project"."end_month") = 1 AND "candidate_project"."end_month" BETWEEN '1950-01-01' AND '2100-12-01')),
	CONSTRAINT "candidate_project_month_range" CHECK ("candidate_project"."end_month" IS NULL OR "candidate_project"."start_month" IS NULL OR "candidate_project"."end_month" >= "candidate_project"."start_month")
);
--> statement-breakpoint
ALTER TABLE "candidate_education" ADD CONSTRAINT "candidate_education_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_experience" ADD CONSTRAINT "candidate_experience_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_project" ADD CONSTRAINT "candidate_project_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidate_education_user_id_idx" ON "candidate_education" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "candidate_experience_user_id_idx" ON "candidate_experience" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "candidate_project_user_id_idx" ON "candidate_project" USING btree ("user_id");