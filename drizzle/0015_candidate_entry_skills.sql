ALTER TABLE "candidate_experience" ADD CONSTRAINT "candidate_experience_id_user_id_unique" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "candidate_project" ADD CONSTRAINT "candidate_project_id_user_id_unique" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "candidate_skill" ADD CONSTRAINT "candidate_skill_id_user_id_unique" UNIQUE("id","user_id");--> statement-breakpoint
CREATE TABLE "candidate_experience_skill" (
	"experience_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "candidate_experience_skill_experience_id_skill_id_pk" PRIMARY KEY("experience_id","skill_id")
);--> statement-breakpoint
CREATE TABLE "candidate_project_skill" (
	"project_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "candidate_project_skill_project_id_skill_id_pk" PRIMARY KEY("project_id","skill_id")
);--> statement-breakpoint
ALTER TABLE "candidate_experience_skill" ADD CONSTRAINT "candidate_experience_skill_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_experience_skill" ADD CONSTRAINT "candidate_experience_skill_entry_fk" FOREIGN KEY ("experience_id","user_id") REFERENCES "public"."candidate_experience"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_experience_skill" ADD CONSTRAINT "candidate_experience_skill_skill_fk" FOREIGN KEY ("skill_id","user_id") REFERENCES "public"."candidate_skill"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_project_skill" ADD CONSTRAINT "candidate_project_skill_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_project_skill" ADD CONSTRAINT "candidate_project_skill_entry_fk" FOREIGN KEY ("project_id","user_id") REFERENCES "public"."candidate_project"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_project_skill" ADD CONSTRAINT "candidate_project_skill_skill_fk" FOREIGN KEY ("skill_id","user_id") REFERENCES "public"."candidate_skill"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidate_experience_skill_skill_idx" ON "candidate_experience_skill" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "candidate_project_skill_skill_idx" ON "candidate_project_skill" USING btree ("skill_id");
