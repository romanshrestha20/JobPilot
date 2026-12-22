import { and, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import {
  applySharedProfileSuggestionsInTransaction,
  sharedProfileSuggestionSchema,
} from "@/features/candidate-profile/suggestion-application";
import { onboardingSuggestion } from "./schema";

export type ApplyResult =
  | { kind: "applied"; ids: string[]; revision: bigint }
  | { kind: "stale"; ids: string[]; revision: bigint }
  | { kind: "invalid"; ids: string[] };

/** AI onboarding adapter into the shared profile application transaction. */
export function createSuggestionApplication(db: PostgresJsDatabase) {
  return guardRepository({
    async apply(userId: string, sessionId: string, ids: string[]): Promise<ApplyResult> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(onboardingSuggestion)
          .where(
            and(
              eq(onboardingSuggestion.userId, userId),
              eq(onboardingSuggestion.sessionId, sessionId),
              inArray(onboardingSuggestion.id, ids),
              inArray(onboardingSuggestion.status, ["accepted", "edited"]),
            ),
          );
        if (rows.length !== ids.length) return { kind: "invalid", ids: rows.map((row) => row.id) };

        const candidates = rows.map((row) => {
          let value: unknown;
          try {
            value = JSON.parse(row.value);
          } catch {
            return null;
          }
          return sharedProfileSuggestionSchema.safeParse({
            source: "ai_onboarding",
            idempotencyKey: row.id,
            operation: row.operation,
            baseRevision: row.baseRevision,
            provenance: { sourceId: row.sessionId, evidence: row.evidence },
            target: row.target,
            value,
          });
        });
        if (candidates.some((candidate) => candidate === null || !candidate.success)) {
          return { kind: "invalid", ids: rows.map((row) => row.id) };
        }
        const suggestions = candidates.flatMap((candidate) =>
          candidate && candidate.success ? [candidate.data] : [],
        );
        const result = await applySharedProfileSuggestionsInTransaction(tx, userId, suggestions);
        if (result.kind === "stale") {
          await tx
            .update(onboardingSuggestion)
            .set({ status: "stale", updatedAt: sql`now()` })
            .where(
              and(eq(onboardingSuggestion.userId, userId), inArray(onboardingSuggestion.id, ids)),
            );
          return { kind: "stale", ids: rows.map((row) => row.id), revision: result.revision };
        }

        const finalized = [...result.applied, ...result.duplicates];
        if (finalized.length > 0) {
          await tx
            .update(onboardingSuggestion)
            .set({ status: "applied", updatedAt: sql`now()` })
            .where(
              and(
                eq(onboardingSuggestion.userId, userId),
                inArray(onboardingSuggestion.id, finalized),
              ),
            );
        }
        if (result.conflicts.length > 0) {
          await tx
            .update(onboardingSuggestion)
            .set({ status: "stale", updatedAt: sql`now()` })
            .where(
              and(
                eq(onboardingSuggestion.userId, userId),
                inArray(onboardingSuggestion.id, result.conflicts),
              ),
            );
        }
        return { kind: "applied", ids: rows.map((row) => row.id), revision: result.revision };
      });
    },
  });
}
