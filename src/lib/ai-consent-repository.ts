import { and, eq, isNull } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { aiConsent } from "@/lib/schema";
import { guardRepository } from "@/lib/db-error";
import {
  type AiConsentRepository,
  type CandidateAiConsent,
  type CandidateAiPurpose,
} from "./ai/consent";

export function createAiConsentRepository(db: PostgresJsDatabase): AiConsentRepository {
  return guardRepository({
    async findActive(userId: string, purpose: CandidateAiPurpose) {
      const [row] = await db
        .select()
        .from(aiConsent)
        .where(
          and(
            eq(aiConsent.userId, userId),
            eq(aiConsent.purpose, purpose),
            isNull(aiConsent.revokedAt),
          ),
        )
        .limit(1);
      return row
        ? {
            purpose: row.purpose as CandidateAiPurpose,
            provider: row.provider as CandidateAiConsent["provider"],
            policyVersion: row.policyVersion,
            grantedAt: row.grantedAt,
            revokedAt: row.revokedAt,
          }
        : null;
    },
    async grant(
      userId: string,
      consent: Pick<CandidateAiConsent, "purpose" | "provider" | "policyVersion">,
    ) {
      const [row] = await db
        .insert(aiConsent)
        .values({ userId, ...consent, revokedAt: null })
        .onConflictDoUpdate({
          target: [aiConsent.userId, aiConsent.purpose],
          set: {
            provider: consent.provider,
            policyVersion: consent.policyVersion,
            grantedAt: new Date(),
            revokedAt: null,
            updatedAt: new Date(),
          },
        })
        .returning();
      return row ?? null;
    },
    async revoke(userId: string, purpose: CandidateAiPurpose) {
      const [row] = await db
        .update(aiConsent)
        .set({ revokedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(aiConsent.userId, userId),
            eq(aiConsent.purpose, purpose),
            isNull(aiConsent.revokedAt),
          ),
        )
        .returning();
      return row ?? null;
    },
  });
}
