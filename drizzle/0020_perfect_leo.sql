CREATE TABLE "candidate_project_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"source_url" text NOT NULL,
	"source_updated_at" timestamp with time zone NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_imported_fingerprint" text NOT NULL,
	"last_imported_payload" jsonb NOT NULL,
	CONSTRAINT "candidate_project_import_user_source_unique" UNIQUE("user_id","source","source_id"),
	CONSTRAINT "candidate_project_import_source_allowed" CHECK ("candidate_project_import"."source" IN ('github')),
	CONSTRAINT "candidate_project_import_source_id_valid" CHECK (char_length("candidate_project_import"."source_id") BETWEEN 1 AND 200),
	CONSTRAINT "candidate_project_import_source_url_valid" CHECK ("candidate_project_import"."source_url" ~ '^https://')
);
--> statement-breakpoint
ALTER TABLE "candidate_project_import" ADD CONSTRAINT "candidate_project_import_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_project_import" ADD CONSTRAINT "candidate_project_import_project_fk" FOREIGN KEY ("project_id","user_id") REFERENCES "public"."candidate_project"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidate_project_import_user_id_idx" ON "candidate_project_import" USING btree ("user_id");