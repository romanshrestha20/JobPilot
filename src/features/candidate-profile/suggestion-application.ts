import { and, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { z } from "zod";
import { guardRepository } from "@/lib/db-error";
import {
  achievementInputSchema,
  certificationInputSchema,
  contactInputSchema,
  preferenceInputSchema,
  professionalLinkInputSchema,
} from "./expanded-validation";
import { toSkillKey } from "./skills/skill-key";
import {
  candidateAchievement,
  candidateCertification,
  candidateContact,
  candidateEducation,
  candidateExperience,
  candidatePreference,
  candidateProfessionalLink,
  candidateProfile,
  candidateProject,
  candidateSkill,
} from "./schema";

const month = (value: string | null | undefined) => (value ? `${value}-01` : null);
const sourceSchema = z.enum(["ai_onboarding", "cv", "github"]);
const provenanceSchema = z.strictObject({
  sourceId: z.string().min(1).max(240),
  sourceUrl: z.url().optional(),
  evidence: z.string().trim().min(1).max(4_000),
});

const valueSchema = z.discriminatedUnion("target", [
  z.strictObject({
    target: z.literal("profile"),
    value: z.strictObject({
      field: z.enum([
        "headline",
        "summary",
        "location",
        "yearsOfExperience",
        "languages",
        "workModes",
      ]),
      value: z.union([
        z.string().trim().min(1).max(2_000),
        z.number().int().min(0).max(60),
        z.array(z.string().trim().min(1).max(120)).max(20),
      ]),
    }),
  }),
  z.strictObject({
    target: z.literal("skill"),
    value: z.strictObject({
      name: z.string().trim().min(1).max(80),
      level: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable().optional(),
      yearsOfExperience: z.number().int().min(0).max(60).nullable().optional(),
      evidence: z.string().trim().min(1).max(500).nullable().optional(),
    }),
  }),
  z.strictObject({
    target: z.literal("experience"),
    value: z.strictObject({
      kind: z.enum(["job", "internship", "volunteer"]),
      title: z.string().trim().min(1).max(120),
      organisation: z.string().trim().min(1).max(120),
      startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      endMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      description: z.string().trim().min(1).max(1_000).nullable(),
    }),
  }),
  z.strictObject({
    target: z.literal("education"),
    value: z.strictObject({
      institution: z.string().trim().min(1).max(120),
      qualification: z.string().trim().min(1).max(120).nullable(),
      fieldOfStudy: z.string().trim().min(1).max(120).nullable(),
      startMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      endMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      description: z.string().trim().min(1).max(1_000).nullable().optional(),
    }),
  }),
  z.strictObject({
    target: z.literal("project"),
    value: z.strictObject({
      name: z.string().trim().min(1).max(120),
      contribution: z.string().trim().min(1).max(500).nullable(),
      description: z.string().trim().min(1).max(1_000).nullable(),
      url: z.url().nullable(),
      startMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      endMonth: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
    }),
  }),
  z.strictObject({ target: z.literal("contact"), value: contactInputSchema }),
  z.strictObject({ target: z.literal("preference"), value: preferenceInputSchema }),
  z.strictObject({ target: z.literal("certification"), value: certificationInputSchema }),
  z.strictObject({ target: z.literal("achievement"), value: achievementInputSchema }),
  z.strictObject({ target: z.literal("professional_link"), value: professionalLinkInputSchema }),
]);

export const sharedProfileSuggestionSchema = z.intersection(
  z.strictObject({
    source: sourceSchema,
    idempotencyKey: z.string().trim().min(1).max(240),
    baseRevision: z.bigint().nonnegative(),
    operation: z.enum(["add", "update"]),
    provenance: provenanceSchema,
  }),
  valueSchema,
);
export type SharedProfileSuggestion = z.infer<typeof sharedProfileSuggestionSchema>;

export type SuggestionApplicationResult = {
  kind: "applied" | "stale" | "invalid";
  applied: string[];
  duplicates: string[];
  conflicts: string[];
  revision: bigint;
};

export type ProfileSuggestionTransaction = Parameters<
  Parameters<PostgresJsDatabase["transaction"]>[0]
>[0];

const normalized = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/**
 * The only profile-write boundary used by imported or AI suggestions. Source modules retain
 * ownership of extraction, review and provenance; this service owns validation, locking,
 * duplicate/conflict decisions, revision increments and the atomic transaction.
 */
export function createSharedProfileSuggestionApplication(db: PostgresJsDatabase) {
  return guardRepository({
    async getRevision(userId: string): Promise<bigint> {
      const [profile] = await db
        .select({ revision: candidateProfile.revision })
        .from(candidateProfile)
        .where(eq(candidateProfile.userId, userId))
        .limit(1);
      return profile?.revision ?? BigInt(0);
    },
    async apply(
      userId: string,
      suggestions: readonly unknown[],
    ): Promise<SuggestionApplicationResult> {
      return db.transaction(async (tx) => {
        const parsed = Array.isArray(suggestions)
          ? suggestions.map((suggestion) => sharedProfileSuggestionSchema.safeParse(suggestion))
          : [];
        if (!Array.isArray(suggestions) || parsed.some((result) => !result.success)) {
          return {
            kind: "invalid",
            applied: [],
            duplicates: [],
            conflicts: [],
            revision: BigInt(0),
          };
        }
        const values = parsed.flatMap((result) => (result.success ? [result.data] : []));
        return applySharedProfileSuggestionsInTransaction(tx, userId, values);
      });
    },
  });
}

type Tx = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

export async function applySharedProfileSuggestionsInTransaction(
  tx: Tx,
  userId: string,
  values: readonly SharedProfileSuggestion[],
): Promise<SuggestionApplicationResult> {
  // Serialize profile creation and all suggestion batches for one owner. The row lock below is
  // sufficient after a profile exists; the advisory lock also closes the first-write race where
  // two concurrent imports both observe no profile row.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`candidate_profile:${userId}`}, 0))`,
  );
  const [profile] = await tx
    .select({ revision: candidateProfile.revision })
    .from(candidateProfile)
    .where(eq(candidateProfile.userId, userId))
    .for("update");
  const currentRevision = profile?.revision ?? BigInt(0);
  if (values.some((value) => value.baseRevision !== currentRevision)) {
    return {
      kind: "stale",
      applied: [],
      duplicates: [],
      conflicts: values.map((value) => value.idempotencyKey),
      revision: currentRevision,
    };
  }
  if (!profile) await tx.insert(candidateProfile).values({ userId });

  const applied: string[] = [];
  const duplicates: string[] = [];
  const conflicts: string[] = [];
  const seen = new Set<string>();
  for (const suggestion of values) {
    if (seen.has(suggestion.idempotencyKey)) {
      duplicates.push(suggestion.idempotencyKey);
      continue;
    }
    seen.add(suggestion.idempotencyKey);
    const result = await applyOne(tx, userId, suggestion);
    if (result === "duplicate") duplicates.push(suggestion.idempotencyKey);
    else if (result === "conflict") conflicts.push(suggestion.idempotencyKey);
    else applied.push(suggestion.idempotencyKey);
  }
  if (applied.length === 0) {
    return { kind: "applied", applied, duplicates, conflicts, revision: currentRevision };
  }
  const [updated] = await tx
    .update(candidateProfile)
    .set({ revision: sql`${candidateProfile.revision} + 1`, updatedAt: sql`now()` })
    .where(eq(candidateProfile.userId, userId))
    .returning({ revision: candidateProfile.revision });
  return {
    kind: "applied",
    applied,
    duplicates,
    conflicts,
    revision: updated?.revision ?? currentRevision,
  };
}

async function applyOne(
  tx: Tx,
  userId: string,
  suggestion: SharedProfileSuggestion,
): Promise<"applied" | "duplicate" | "conflict"> {
  switch (suggestion.target) {
    case "profile":
      if (suggestion.operation === "add") {
        const [profile] = await tx
          .select()
          .from(candidateProfile)
          .where(eq(candidateProfile.userId, userId))
          .limit(1);
        const current = profile?.[suggestion.value.field];
        if (current !== null && current !== undefined && current !== "") return "conflict";
      }
      await tx
        .update(candidateProfile)
        .set({ [suggestion.value.field]: suggestion.value.value })
        .where(eq(candidateProfile.userId, userId));
      return "applied";
    case "skill": {
      const skillKey = toSkillKey(suggestion.value.name);
      const [existing] = await tx
        .select({ id: candidateSkill.id })
        .from(candidateSkill)
        .where(and(eq(candidateSkill.userId, userId), eq(candidateSkill.skillKey, skillKey)))
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateSkill).values({
        userId,
        skillKey,
        displayName: suggestion.value.name,
        level: suggestion.value.level ?? null,
        yearsOfExperience: suggestion.value.yearsOfExperience ?? null,
        evidence: suggestion.value.evidence ?? null,
      });
      return "applied";
    }
    case "experience": {
      const [existing] = await tx
        .select({ id: candidateExperience.id })
        .from(candidateExperience)
        .where(
          and(
            eq(candidateExperience.userId, userId),
            sql`lower(btrim(${candidateExperience.title})) = ${normalized(suggestion.value.title)} AND lower(btrim(${candidateExperience.organisation})) = ${normalized(suggestion.value.organisation)} AND ${candidateExperience.startMonth} = ${month(suggestion.value.startMonth)}`,
          ),
        )
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateExperience).values({
        userId,
        kind: suggestion.value.kind,
        title: suggestion.value.title,
        organisation: suggestion.value.organisation,
        startMonth: month(suggestion.value.startMonth)!,
        endMonth: month(suggestion.value.endMonth),
        description: suggestion.value.description,
      });
      return "applied";
    }
    case "education": {
      const [existing] = await tx
        .select({ id: candidateEducation.id })
        .from(candidateEducation)
        .where(
          and(
            eq(candidateEducation.userId, userId),
            sql`lower(btrim(${candidateEducation.institution})) = ${normalized(suggestion.value.institution)} AND lower(btrim(coalesce(${candidateEducation.qualification}, ''))) = ${normalized(suggestion.value.qualification)}`,
          ),
        )
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateEducation).values({
        userId,
        institution: suggestion.value.institution,
        qualification: suggestion.value.qualification,
        fieldOfStudy: suggestion.value.fieldOfStudy,
        startMonth: month(suggestion.value.startMonth),
        endMonth: month(suggestion.value.endMonth),
        description: suggestion.value.description ?? null,
      });
      return "applied";
    }
    case "project": {
      const [existing] = await tx
        .select({ id: candidateProject.id, url: candidateProject.url })
        .from(candidateProject)
        .where(
          and(
            eq(candidateProject.userId, userId),
            sql`lower(btrim(${candidateProject.name})) = ${normalized(suggestion.value.name)} AND lower(btrim(coalesce(${candidateProject.url}, ''))) = ${normalized(suggestion.value.url)}`,
          ),
        )
        .limit(1);
      if (existing) {
        return normalized(existing.url) === normalized(suggestion.value.url)
          ? "duplicate"
          : "conflict";
      }
      await tx.insert(candidateProject).values({
        userId,
        name: suggestion.value.name,
        contribution: suggestion.value.contribution,
        description: suggestion.value.description,
        url: suggestion.value.url,
        startMonth: month(suggestion.value.startMonth),
        endMonth: month(suggestion.value.endMonth),
      });
      return "applied";
    }
    case "contact":
      await tx
        .insert(candidateContact)
        .values({
          userId,
          phone: suggestion.value.phone ?? null,
          visibility: suggestion.value.visibility,
        })
        .onConflictDoUpdate({
          target: candidateContact.userId,
          set: {
            phone: suggestion.value.phone ?? null,
            visibility: suggestion.value.visibility,
            updatedAt: sql`now()`,
          },
        });
      return "applied";
    case "preference":
      await tx
        .insert(candidatePreference)
        .values({
          userId,
          preferredJobTitles: suggestion.value.preferredJobTitles,
          preferredIndustries: suggestion.value.preferredIndustries,
          employmentTypes: suggestion.value.employmentTypes,
          preferredLocations: suggestion.value.preferredLocations,
          availability: suggestion.value.availability ?? null,
          noticePeriodDays: suggestion.value.noticePeriodDays ?? null,
          availableFrom: suggestion.value.availableFrom
            ? suggestion.value.availableFrom.toISOString().slice(0, 10)
            : null,
          salaryMin: suggestion.value.salaryMin ?? null,
          salaryMax: suggestion.value.salaryMax ?? null,
          salaryCurrency: suggestion.value.salaryCurrency ?? null,
          salaryPeriod: suggestion.value.salaryPeriod ?? null,
        })
        .onConflictDoUpdate({
          target: candidatePreference.userId,
          set: {
            preferredJobTitles: suggestion.value.preferredJobTitles,
            preferredIndustries: suggestion.value.preferredIndustries,
            employmentTypes: suggestion.value.employmentTypes,
            preferredLocations: suggestion.value.preferredLocations,
            availability: suggestion.value.availability ?? null,
            noticePeriodDays: suggestion.value.noticePeriodDays ?? null,
            availableFrom: suggestion.value.availableFrom
              ? suggestion.value.availableFrom.toISOString().slice(0, 10)
              : null,
            salaryMin: suggestion.value.salaryMin ?? null,
            salaryMax: suggestion.value.salaryMax ?? null,
            salaryCurrency: suggestion.value.salaryCurrency ?? null,
            salaryPeriod: suggestion.value.salaryPeriod ?? null,
            updatedAt: sql`now()`,
          },
        });
      return "applied";
    case "certification": {
      const [existing] = await tx
        .select({ id: candidateCertification.id })
        .from(candidateCertification)
        .where(
          and(
            eq(candidateCertification.userId, userId),
            sql`lower(btrim(${candidateCertification.name})) = ${normalized(suggestion.value.name)} AND lower(btrim(coalesce(${candidateCertification.issuer}, ''))) = ${normalized(suggestion.value.issuer)}`,
          ),
        )
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateCertification).values({
        userId,
        name: suggestion.value.name,
        issuer: suggestion.value.issuer ?? null,
        issuedMonth: month(suggestion.value.issuedMonth),
        expiresMonth: month(suggestion.value.expiresMonth),
        credentialUrl: suggestion.value.credentialUrl ?? null,
        credentialId: suggestion.value.credentialId ?? null,
      });
      return "applied";
    }
    case "achievement": {
      const [existing] = await tx
        .select({ id: candidateAchievement.id })
        .from(candidateAchievement)
        .where(
          and(
            eq(candidateAchievement.userId, userId),
            sql`lower(btrim(${candidateAchievement.title})) = ${normalized(suggestion.value.title)} AND lower(btrim(${candidateAchievement.description})) = ${normalized(suggestion.value.description)} AND coalesce(${candidateAchievement.achievedMonth}, DATE '0001-01-01') = coalesce(${month(suggestion.value.achievedMonth)}, DATE '0001-01-01')`,
          ),
        )
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateAchievement).values({
        userId,
        title: suggestion.value.title,
        description: suggestion.value.description,
        achievedMonth: month(suggestion.value.achievedMonth),
        experienceId: suggestion.value.experienceId ?? null,
        projectId: suggestion.value.projectId ?? null,
      });
      return "applied";
    }
    case "professional_link": {
      const [existing] = await tx
        .select({ id: candidateProfessionalLink.id })
        .from(candidateProfessionalLink)
        .where(
          and(
            eq(candidateProfessionalLink.userId, userId),
            sql`lower(btrim(${candidateProfessionalLink.url})) = ${normalized(suggestion.value.url)}`,
          ),
        )
        .limit(1);
      if (existing) return "duplicate";
      await tx.insert(candidateProfessionalLink).values({
        userId,
        kind: suggestion.value.kind,
        label: suggestion.value.label ?? null,
        url: suggestion.value.url,
      });
      return "applied";
    }
  }
}

export const sharedSuggestionSources = sourceSchema;
