import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import { toStoredMonth } from "@/features/candidate-profile/entry-fields";
import { applySharedProfileSuggestionsInTransaction } from "@/features/candidate-profile/suggestion-application";
import {
  candidateProfile,
  candidateProject,
  candidateProjectImport,
} from "@/features/candidate-profile/schema";
import type { PortfolioSuggestion } from "./types";

export type ImportedProjectPayload = Pick<
  PortfolioSuggestion,
  "name" | "description" | "contribution" | "skills" | "startMonth" | "endMonth" | "homepage"
>;

export type ProjectImportRecord = typeof candidateProjectImport.$inferSelect;

type Db = PostgresJsDatabase;

const payloadFor = (suggestion: PortfolioSuggestion): ImportedProjectPayload => ({
  name: suggestion.name,
  description: suggestion.description,
  contribution: suggestion.contribution,
  skills: suggestion.skills,
  startMonth: suggestion.startMonth,
  endMonth: suggestion.endMonth,
  homepage: suggestion.homepage,
});

export function importedProjectFingerprint(suggestion: PortfolioSuggestion): string {
  return createHash("sha256")
    .update(JSON.stringify({ sourceId: suggestion.sourceId, payload: payloadFor(suggestion) }))
    .digest("hex");
}

/**
 * Persists source provenance separately from the editable project row. Re-imports update a row
 * only when it has not been edited since the previous import; this preserves every user edit.
 */
export function createPortfolioImportRepository(db: Db) {
  return guardRepository({
    async listByUserId(userId: string): Promise<ProjectImportRecord[]> {
      return db
        .select()
        .from(candidateProjectImport)
        .where(eq(candidateProjectImport.userId, userId));
    },

    async accept(userId: string, suggestion: PortfolioSuggestion) {
      const payload = payloadFor(suggestion);
      const fingerprint = importedProjectFingerprint(suggestion);
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(candidateProjectImport)
          .where(
            and(
              eq(candidateProjectImport.userId, userId),
              eq(candidateProjectImport.source, suggestion.source),
              eq(candidateProjectImport.sourceId, suggestion.sourceId),
            ),
          )
          .limit(1);
        if (existing) return { ok: false as const, reason: "already_imported" as const };

        const [profile] = await tx
          .select({ revision: candidateProfile.revision })
          .from(candidateProfile)
          .where(eq(candidateProfile.userId, userId))
          .for("update");
        const applied = await applySharedProfileSuggestionsInTransaction(tx, userId, [
          {
            source: "github",
            idempotencyKey: `github:${suggestion.source}:${suggestion.sourceId}`,
            operation: "add",
            baseRevision: profile?.revision ?? BigInt(0),
            provenance: {
              sourceId: suggestion.sourceId,
              sourceUrl: suggestion.sourceUrl,
              evidence: `Reviewed GitHub repository ${suggestion.sourceId}`,
            },
            target: "project",
            value: {
              name: suggestion.name,
              contribution: suggestion.contribution,
              description: suggestion.description,
              url: suggestion.sourceUrl,
              startMonth: suggestion.startMonth,
              endMonth: suggestion.endMonth,
            },
          },
        ]);
        if (applied.duplicates.length > 0) {
          return { ok: false as const, reason: "duplicate_project" as const };
        }
        if (applied.kind !== "applied" || applied.applied.length === 0) {
          return { ok: false as const, reason: "profile_changed" as const };
        }
        const [project] = await tx
          .select()
          .from(candidateProject)
          .where(
            and(
              eq(candidateProject.userId, userId),
              eq(candidateProject.name, suggestion.name),
              eq(candidateProject.url, suggestion.sourceUrl),
            ),
          )
          .orderBy(desc(candidateProject.createdAt))
          .limit(1);
        if (!project) return { ok: false as const, reason: "not_found" as const };
        const [record] = await tx
          .insert(candidateProjectImport)
          .values({
            userId,
            projectId: project.id,
            source: suggestion.source,
            sourceId: suggestion.sourceId,
            sourceUrl: suggestion.sourceUrl,
            sourceUpdatedAt: suggestion.sourceUpdatedAt,
            lastImportedFingerprint: fingerprint,
            lastImportedPayload: payload,
          })
          .returning();
        return { ok: true as const, project, record };
      });
    },

    async reimport(userId: string, suggestion: PortfolioSuggestion) {
      const fingerprint = importedProjectFingerprint(suggestion);
      const payload = payloadFor(suggestion);
      return db.transaction(async (tx) => {
        const [record] = await tx
          .select()
          .from(candidateProjectImport)
          .where(
            and(
              eq(candidateProjectImport.userId, userId),
              eq(candidateProjectImport.source, suggestion.source),
              eq(candidateProjectImport.sourceId, suggestion.sourceId),
            ),
          )
          .limit(1);
        if (!record) return { ok: false as const, reason: "not_imported" as const };
        if (record.lastImportedFingerprint === fingerprint) {
          return { ok: true as const, changed: false as const, record };
        }

        const [project] = await tx
          .select()
          .from(candidateProject)
          .where(
            and(eq(candidateProject.id, record.projectId), eq(candidateProject.userId, userId)),
          )
          .limit(1);
        if (!project) return { ok: false as const, reason: "not_found" as const };

        // Any edit after the last import is a user edit; leave the project untouched.
        if (project.updatedAt > record.importedAt) {
          return {
            ok: true as const,
            changed: false as const,
            skipped: "user_edited" as const,
            record,
          };
        }

        const [updated] = await tx
          .update(candidateProject)
          .set({
            name: suggestion.name,
            contribution: suggestion.contribution,
            description: suggestion.description,
            url: suggestion.sourceUrl,
            startMonth: toStoredMonth(suggestion.startMonth),
            endMonth: toStoredMonth(suggestion.endMonth),
            updatedAt: new Date(),
          })
          .where(and(eq(candidateProject.id, project.id), eq(candidateProject.userId, userId)))
          .returning();
        const [updatedRecord] = await tx
          .update(candidateProjectImport)
          .set({
            sourceUrl: suggestion.sourceUrl,
            sourceUpdatedAt: suggestion.sourceUpdatedAt,
            importedAt: new Date(),
            lastImportedFingerprint: fingerprint,
            lastImportedPayload: payload,
          })
          .where(
            and(
              eq(candidateProjectImport.id, record.id),
              eq(candidateProjectImport.userId, userId),
            ),
          )
          .returning();
        return {
          ok: true as const,
          changed: true as const,
          project: updated,
          record: updatedRecord,
        };
      });
    },
  });
}
