import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import { candidateProfile } from "@/features/candidate-profile/schema";
import {
  onboardingMessage,
  onboardingSession,
  onboardingSuggestion,
  onboardingTurn,
} from "./schema";
import type { OnboardingMethod, OnboardingSection, OnboardingSessionStatus } from "./session";
import type { ProviderSnapshot } from "@/lib/ai/provider-snapshot";
import { onboardingUserMessageSchema } from "./conversation";
import { DEFAULT_ONBOARDING_LIMITS } from "./limits";

const resumeStatuses: OnboardingSessionStatus[] = ["active", "paused", "skipped"];

export function createOnboardingRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async startOrResume(userId: string, method: OnboardingMethod) {
      return db.transaction(async (tx) => {
        // The partial active-session rule is protected here even before its production index is
        // deployed. The lock makes the read-then-insert path idempotent under concurrent starts.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${"onboarding_session:" + userId}, 0))`,
        );
        const existing = await tx
          .select()
          .from(onboardingSession)
          .where(
            and(
              eq(onboardingSession.userId, userId),
              inArray(onboardingSession.status, resumeStatuses),
            ),
          )
          .orderBy(desc(onboardingSession.updatedAt))
          .limit(1);
        if (existing[0]) {
          if (existing[0].method !== method) {
            const [updated] = await tx
              .update(onboardingSession)
              .set({ method, updatedAt: sql`now()` })
              .where(eq(onboardingSession.id, existing[0].id))
              .returning();
            return updated ?? existing[0];
          }
          return existing[0];
        }
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(onboardingSession)
          .where(eq(onboardingSession.userId, userId));
        if (count >= DEFAULT_ONBOARDING_LIMITS.maxStoredConversationsPerUser) return null;
        const [created] = await tx.insert(onboardingSession).values({ userId, method }).returning();
        return created ?? null;
      });
    },
    async consent(userId: string, sessionId: string) {
      const [row] = await db
        .update(onboardingSession)
        .set({ privacyConsentAt: sql`now()`, method: "ai", updatedAt: sql`now()` })
        .where(
          and(
            eq(onboardingSession.id, sessionId),
            eq(onboardingSession.userId, userId),
            inArray(onboardingSession.status, resumeStatuses),
          ),
        )
        .returning();
      return row ?? null;
    },
    async findForUser(userId: string, sessionId: string) {
      const [row] = await db
        .select()
        .from(onboardingSession)
        .where(and(eq(onboardingSession.id, sessionId), eq(onboardingSession.userId, userId)))
        .limit(1);
      return row ?? null;
    },
    async setSection(userId: string, sessionId: string, section: OnboardingSection) {
      const [row] = await db
        .update(onboardingSession)
        .set({ currentSection: section, updatedAt: sql`now()` })
        .where(
          and(
            eq(onboardingSession.id, sessionId),
            eq(onboardingSession.userId, userId),
            inArray(onboardingSession.status, resumeStatuses),
          ),
        )
        .returning();
      return row ?? null;
    },
    async transition(userId: string, sessionId: string, status: OnboardingSessionStatus) {
      const [row] = await db
        .update(onboardingSession)
        .set({
          status,
          updatedAt: sql`now()`,
          completedAt: status === "completed" ? sql`now()` : null,
          deletedAt: status === "deleted" ? sql`now()` : null,
        })
        .where(and(eq(onboardingSession.id, sessionId), eq(onboardingSession.userId, userId)))
        .returning();
      return row ?? null;
    },
    async listMessages(userId: string, sessionId: string) {
      return db
        .select()
        .from(onboardingMessage)
        .where(
          and(eq(onboardingMessage.userId, userId), eq(onboardingMessage.sessionId, sessionId)),
        )
        .orderBy(onboardingMessage.sequence)
        .limit(20);
    },
    async listTurns(userId: string, sessionId: string) {
      return db
        .select({
          id: onboardingTurn.id,
          status: onboardingTurn.status,
          failureCode: onboardingTurn.failureCode,
          attempts: onboardingTurn.attempts,
          createdAt: onboardingTurn.createdAt,
          completedAt: onboardingTurn.completedAt,
        })
        .from(onboardingTurn)
        .where(and(eq(onboardingTurn.userId, userId), eq(onboardingTurn.sessionId, sessionId)))
        .orderBy(desc(onboardingTurn.createdAt))
        .limit(10);
    },
    async createTurn(
      userId: string,
      sessionId: string,
      content: string,
      snapshot?: ProviderSnapshot | null,
    ) {
      const messageInput = onboardingUserMessageSchema.safeParse(content);
      // The service validates normal requests. Keep malformed non-string values on the database
      // path so repository guard tests and database error sanitization remain effective.
      if (!messageInput.success && typeof content === "string") return null;
      const persistedContent = messageInput.success ? messageInput.data : (content as string);
      return db.transaction(async (tx) => {
        const [session] = await tx
          .select({ id: onboardingSession.id })
          .from(onboardingSession)
          .where(
            and(
              eq(onboardingSession.id, sessionId),
              eq(onboardingSession.userId, userId),
              inArray(onboardingSession.status, resumeStatuses),
            ),
          )
          .limit(1);
        if (!session) return null;
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(onboardingMessage)
          .where(
            and(eq(onboardingMessage.sessionId, sessionId), eq(onboardingMessage.userId, userId)),
          );
        if (count >= DEFAULT_ONBOARDING_LIMITS.maxMessagesPerConversation) return null;
        const [{ concurrent }] = await tx
          .select({
            concurrent: sql<number>`count(*)::int`,
          })
          .from(onboardingTurn)
          .where(
            and(
              eq(onboardingTurn.sessionId, sessionId),
              eq(onboardingTurn.userId, userId),
              sql`${onboardingTurn.status} IN ('pending', 'processing')`,
            ),
          );
        if (concurrent >= DEFAULT_ONBOARDING_LIMITS.maxConcurrentTurnsPerSession) return null;
        const [{ daily }] = await tx
          .select({ daily: sql<number>`count(*)::int` })
          .from(onboardingTurn)
          .where(
            and(
              eq(onboardingTurn.userId, userId),
              sql`${onboardingTurn.createdAt} >= now() - interval '24 hours'`,
            ),
          );
        if (daily >= DEFAULT_ONBOARDING_LIMITS.maxAiTurnsPerDay) return null;
        const [last] = await tx
          .select({ sequence: onboardingMessage.sequence })
          .from(onboardingMessage)
          .where(eq(onboardingMessage.sessionId, sessionId))
          .orderBy(desc(onboardingMessage.sequence))
          .limit(1);
        const [userMessage] = await tx
          .insert(onboardingMessage)
          .values({
            sessionId,
            userId,
            role: "user",
            sequence: (last?.sequence ?? -1) + 1,
            content: persistedContent,
          })
          .returning();
        if (!userMessage) return null;
        const [turn] = await tx
          .insert(onboardingTurn)
          .values({
            sessionId,
            userId,
            userMessageId: userMessage.id,
            provider: snapshot?.provider ?? null,
            model: snapshot?.model ?? null,
            requestedTask: snapshot?.task ?? "onboarding_conversation",
            dataClassification: snapshot?.dataClassification ?? "candidate_data",
            policyVersion: snapshot?.policyVersion ?? "cloud-routing-v1",
          })
          .returning();
        return { turn, message: userMessage };
      });
    },
    async claimTurn(userId: string, turnId: string) {
      const [row] = await db
        .update(onboardingTurn)
        .set({
          status: "processing",
          attempts: sql`${onboardingTurn.attempts} + 1`,
          processingStartedAt: sql`now()`,
        })
        .where(
          and(
            eq(onboardingTurn.id, turnId),
            eq(onboardingTurn.userId, userId),
            eq(onboardingTurn.status, "pending"),
          ),
        )
        .returning();
      return row ?? null;
    },
    async recoverStaleTurns(before: Date, maxAttempts: number, limit = 50) {
      // postgres.js does not bind Date objects in interpolated Drizzle SQL fragments. Keep the
      // cutoff typed as an ISO timestamp so stale recovery can run in the real worker as well as
      // in the in-memory contract tests.
      const beforeIso = before instanceof Date ? before.toISOString() : String(before);
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${"onboarding_recovery"}, 0))`,
        );
        const stale = await tx
          .select({
            id: onboardingTurn.id,
            userId: onboardingTurn.userId,
            sessionId: onboardingTurn.sessionId,
            attempts: onboardingTurn.attempts,
          })
          .from(onboardingTurn)
          .where(
            and(
              inArray(onboardingTurn.status, ["pending", "processing"]),
              sql`(${onboardingTurn.processingStartedAt} < ${beforeIso} OR (${onboardingTurn.status} = 'pending' AND ${onboardingTurn.createdAt} < ${beforeIso}))`,
            ),
          )
          .orderBy(asc(onboardingTurn.createdAt))
          .limit(limit);
        const requeue: Array<{ turnId: string; sessionId: string; userId: string }> = [];
        let failed = 0;
        for (const turn of stale) {
          if (turn.attempts >= maxAttempts) {
            const [ended] = await tx
              .update(onboardingTurn)
              .set({
                status: "failed",
                failureCode: "retries_exhausted",
                completedAt: sql`now()`,
                processingStartedAt: null,
              })
              .where(
                and(
                  eq(onboardingTurn.id, turn.id),
                  inArray(onboardingTurn.status, ["pending", "processing"]),
                ),
              )
              .returning({ id: onboardingTurn.id });
            if (ended) failed += 1;
            continue;
          }
          const [reset] = await tx
            .update(onboardingTurn)
            .set({ status: "pending", failureCode: null, processingStartedAt: null })
            .where(
              and(
                eq(onboardingTurn.id, turn.id),
                inArray(onboardingTurn.status, ["pending", "processing"]),
              ),
            )
            .returning({ id: onboardingTurn.id });
          if (reset)
            requeue.push({ turnId: turn.id, sessionId: turn.sessionId, userId: turn.userId });
        }
        return { requeue, failed };
      });
    },
    async loadTurn(userId: string, turnId: string) {
      const [turn] = await db
        .select()
        .from(onboardingTurn)
        .where(and(eq(onboardingTurn.id, turnId), eq(onboardingTurn.userId, userId)))
        .limit(1);
      if (!turn) return null;
      const messages = await db
        .select()
        .from(onboardingMessage)
        .where(
          and(
            eq(onboardingMessage.sessionId, turn.sessionId),
            eq(onboardingMessage.userId, userId),
          ),
        )
        .orderBy(desc(onboardingMessage.sequence))
        .limit(20);
      return { turn, messages: messages.reverse() };
    },
    async completeTurn(
      userId: string,
      turnId: string,
      response: {
        kind: string;
        facts: unknown[];
        suggestions: Array<{
          target: string;
          operation: string;
          value: unknown;
          evidenceFactIndexes: number[];
        }>;
        clarificationQuestions: string[];
      },
    ) {
      return db.transaction(async (tx) => {
        const [turn] = await tx
          .select()
          .from(onboardingTurn)
          .where(
            and(
              eq(onboardingTurn.id, turnId),
              eq(onboardingTurn.userId, userId),
              eq(onboardingTurn.status, "processing"),
            ),
          )
          .limit(1);
        if (!turn) return false;
        const [last] = await tx
          .select({ sequence: onboardingMessage.sequence })
          .from(onboardingMessage)
          .where(eq(onboardingMessage.sessionId, turn.sessionId))
          .orderBy(desc(onboardingMessage.sequence))
          .limit(1);
        const assistantContent = JSON.stringify({
          kind: response.kind,
          clarificationQuestions: response.clarificationQuestions,
        });
        const [profile] = await tx
          .select({ revision: candidateProfile.revision })
          .from(candidateProfile)
          .where(eq(candidateProfile.userId, userId))
          .limit(1);
        await tx.insert(onboardingMessage).values({
          sessionId: turn.sessionId,
          userId,
          role: "assistant",
          sequence: (last?.sequence ?? -1) + 1,
          content: assistantContent,
        });
        for (const suggestion of response.suggestions) {
          const fact = suggestion.evidenceFactIndexes
            .map((index) => response.facts[index])
            .filter((value) => value !== undefined);
          const evidence =
            fact[0] && typeof fact[0] === "object" && fact[0] !== null && "evidence" in fact[0]
              ? (fact[0] as { evidence: unknown }).evidence
              : null;
          if (!evidence) continue;
          await tx.insert(onboardingSuggestion).values({
            userId,
            sessionId: turn.sessionId,
            target: suggestion.target,
            operation: suggestion.operation,
            value: JSON.stringify(suggestion.value),
            evidence: JSON.stringify(evidence),
            identityKey: `${suggestion.target}:${JSON.stringify(suggestion.value)}`.slice(0, 240),
            baseRevision: profile?.revision ?? BigInt(0),
            status: "pending",
          });
        }
        await tx
          .update(onboardingTurn)
          .set({
            status: "completed",
            failureCode: null,
            completedAt: sql`now()`,
            processingStartedAt: null,
          })
          .where(eq(onboardingTurn.id, turnId));
        return true;
      });
    },
    async failTurn(userId: string, turnId: string, failureCode: string) {
      const [row] = await db
        .update(onboardingTurn)
        .set({ status: "failed", failureCode, completedAt: sql`now()`, processingStartedAt: null })
        .where(
          and(
            eq(onboardingTurn.id, turnId),
            eq(onboardingTurn.userId, userId),
            eq(onboardingTurn.status, "processing"),
          ),
        )
        .returning();
      return row ?? null;
    },
    async retryTurn(userId: string, turnId: string, failureCode: string) {
      const [row] = await db
        .update(onboardingTurn)
        .set({ status: "pending", failureCode, processingStartedAt: null })
        .where(
          and(
            eq(onboardingTurn.id, turnId),
            eq(onboardingTurn.userId, userId),
            eq(onboardingTurn.status, "processing"),
          ),
        )
        .returning();
      return row ?? null;
    },
    async listSuggestions(userId: string, sessionId: string) {
      return db
        .select()
        .from(onboardingSuggestion)
        .where(
          and(
            eq(onboardingSuggestion.userId, userId),
            eq(onboardingSuggestion.sessionId, sessionId),
          ),
        )
        .orderBy(desc(onboardingSuggestion.createdAt))
        .limit(50);
    },
    async reviewSuggestion(
      userId: string,
      suggestionId: string,
      status: "accepted" | "edited" | "rejected",
      value?: unknown,
    ) {
      const [row] = await db
        .update(onboardingSuggestion)
        .set({
          status,
          ...(value === undefined ? {} : { value: JSON.stringify(value) }),
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(onboardingSuggestion.id, suggestionId),
            eq(onboardingSuggestion.userId, userId),
            eq(onboardingSuggestion.status, "pending"),
          ),
        )
        .returning();
      return row ?? null;
    },
  });
}
