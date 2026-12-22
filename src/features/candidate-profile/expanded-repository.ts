import { and, asc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import {
  candidateAchievement,
  candidateCertification,
  candidateContact,
  candidatePreference,
  candidateProfessionalLink,
  candidateProfile,
} from "./schema";
import type {
  AchievementInput,
  CertificationInput,
  ContactInput,
  PreferenceInput,
  ProfessionalLinkInput,
} from "./expanded-validation";

export type ExpandedProfileRepository = ReturnType<typeof createExpandedProfileRepository>;

function monthToDate(value: string | null | undefined): string | null {
  return value ? `${value}-01` : null;
}

async function bumpRevision(
  tx: Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0],
  userId: string,
) {
  await tx
    .update(candidateProfile)
    .set({ revision: sql`${candidateProfile.revision} + 1`, updatedAt: sql`now()` })
    .where(eq(candidateProfile.userId, userId));
}

export function createExpandedProfileRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async get(userId: string) {
      const [contact] = await db
        .select()
        .from(candidateContact)
        .where(eq(candidateContact.userId, userId));
      const [preferences] = await db
        .select()
        .from(candidatePreference)
        .where(eq(candidatePreference.userId, userId));
      const certifications = await db
        .select()
        .from(candidateCertification)
        .where(eq(candidateCertification.userId, userId))
        .orderBy(asc(candidateCertification.name), asc(candidateCertification.id));
      const achievements = await db
        .select()
        .from(candidateAchievement)
        .where(eq(candidateAchievement.userId, userId))
        .orderBy(asc(candidateAchievement.achievedMonth), asc(candidateAchievement.id));
      const professionalLinks = await db
        .select()
        .from(candidateProfessionalLink)
        .where(eq(candidateProfessionalLink.userId, userId))
        .orderBy(asc(candidateProfessionalLink.kind), asc(candidateProfessionalLink.id));
      return {
        contact: contact ?? null,
        preferences: preferences ?? null,
        certifications,
        achievements,
        professionalLinks,
      };
    },

    async upsertContact(userId: string, input: ContactInput) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(candidateContact)
          .values({ userId, phone: input.phone ?? null, visibility: input.visibility })
          .onConflictDoUpdate({
            target: candidateContact.userId,
            set: {
              phone: input.phone ?? null,
              visibility: input.visibility,
              updatedAt: sql`now()`,
            },
          })
          .returning();
        await bumpRevision(tx, userId);
        return row;
      });
    },

    async upsertPreferences(userId: string, input: PreferenceInput) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(candidatePreference)
          .values({
            userId,
            preferredJobTitles: input.preferredJobTitles,
            preferredIndustries: input.preferredIndustries,
            employmentTypes: input.employmentTypes,
            preferredLocations: input.preferredLocations,
            availability: input.availability ?? null,
            noticePeriodDays: input.noticePeriodDays ?? null,
            availableFrom: input.availableFrom
              ? input.availableFrom.toISOString().slice(0, 10)
              : null,
            salaryMin: input.salaryMin ?? null,
            salaryMax: input.salaryMax ?? null,
            salaryCurrency: input.salaryCurrency ?? null,
            salaryPeriod: input.salaryPeriod ?? null,
          })
          .onConflictDoUpdate({
            target: candidatePreference.userId,
            set: {
              preferredJobTitles: input.preferredJobTitles,
              preferredIndustries: input.preferredIndustries,
              employmentTypes: input.employmentTypes,
              preferredLocations: input.preferredLocations,
              availability: input.availability ?? null,
              noticePeriodDays: input.noticePeriodDays ?? null,
              availableFrom: input.availableFrom
                ? input.availableFrom.toISOString().slice(0, 10)
                : null,
              salaryMin: input.salaryMin ?? null,
              salaryMax: input.salaryMax ?? null,
              salaryCurrency: input.salaryCurrency ?? null,
              salaryPeriod: input.salaryPeriod ?? null,
              updatedAt: sql`now()`,
            },
          })
          .returning();
        await bumpRevision(tx, userId);
        return row;
      });
    },

    async addCertification(userId: string, input: CertificationInput) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(candidateCertification)
          .values({
            userId,
            name: input.name,
            issuer: input.issuer ?? null,
            issuedMonth: monthToDate(input.issuedMonth),
            expiresMonth: monthToDate(input.expiresMonth),
            credentialUrl: input.credentialUrl ?? null,
            credentialId: input.credentialId ?? null,
          })
          .returning();
        await bumpRevision(tx, userId);
        return row;
      });
    },

    async removeCertification(userId: string, id: string) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .delete(candidateCertification)
          .where(and(eq(candidateCertification.id, id), eq(candidateCertification.userId, userId)))
          .returning({ id: candidateCertification.id });
        if (rows.length) await bumpRevision(tx, userId);
        return rows.length > 0;
      });
    },

    async addAchievement(userId: string, input: AchievementInput) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(candidateAchievement)
          .values({
            userId,
            title: input.title,
            description: input.description,
            achievedMonth: monthToDate(input.achievedMonth),
            experienceId: input.experienceId ?? null,
            projectId: input.projectId ?? null,
          })
          .returning();
        await bumpRevision(tx, userId);
        return row;
      });
    },

    async removeAchievement(userId: string, id: string) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .delete(candidateAchievement)
          .where(and(eq(candidateAchievement.id, id), eq(candidateAchievement.userId, userId)))
          .returning({ id: candidateAchievement.id });
        if (rows.length) await bumpRevision(tx, userId);
        return rows.length > 0;
      });
    },

    async addProfessionalLink(userId: string, input: ProfessionalLinkInput) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(candidateProfessionalLink)
          .values({
            userId,
            kind: input.kind,
            label: input.label ?? null,
            url: input.url,
          })
          .returning();
        await bumpRevision(tx, userId);
        return row;
      });
    },

    async removeProfessionalLink(userId: string, id: string) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .delete(candidateProfessionalLink)
          .where(
            and(eq(candidateProfessionalLink.id, id), eq(candidateProfessionalLink.userId, userId)),
          )
          .returning({ id: candidateProfessionalLink.id });
        if (rows.length) await bumpRevision(tx, userId);
        return rows.length > 0;
      });
    },
  });
}
