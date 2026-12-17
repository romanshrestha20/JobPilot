import { randomUUID } from "node:crypto";
import {
  ACTIVE_STATUSES,
  DRAFT_KINDS,
  type DraftKind,
  type FailureCode,
} from "./domain/draft-state";
import type { CreatePendingOutcome, DraftRecord, DraftRepository, KindRuns } from "./repository";

/**
 * In-memory stand-in for the repository with the same conditional-transition rules, for tests of
 * the use cases that need no database. Every operation is scoped by owner, like the real one.
 */
export function createMemoryDraftRepository(now: () => Date = () => new Date()) {
  const rows = new Map<string, DraftRecord>();
  const order = new Map<string, number>();

  const scoped = (userId: string, draftId: string) => {
    const row = rows.get(draftId);
    return row && row.userId === userId ? row : null;
  };
  const touch = (row: DraftRecord, patch: Partial<DraftRecord>) => {
    Object.assign(row, patch, { updatedAt: now() });
    return { ...row };
  };

  const repository: DraftRepository = {
    async createPendingForUser(userId, jobId, { kind, dailyLimit }): Promise<CreatePendingOutcome> {
      const mine = [...rows.values()].filter((row) => row.userId === userId);
      const active = mine.find(
        (row) =>
          row.jobId === jobId &&
          row.kind === kind &&
          (ACTIVE_STATUSES as readonly string[]).includes(row.status),
      );
      if (active) return { kind: "already_active", record: { ...active } };
      if (mine.filter((row) => row.failureCode !== "enqueue_failed").length >= dailyLimit) {
        return { kind: "quota_exceeded" };
      }
      const at = now();
      const record: DraftRecord = {
        id: randomUUID(),
        userId,
        jobId,
        kind,
        status: "pending",
        failureCode: null,
        attempts: 0,
        sourceAnalysisId: null,
        inputHash: null,
        promptVersion: null,
        provider: null,
        model: null,
        requestedTask: kind === "cv_tailoring" ? "draft_cv_tailoring" : "draft_cover_letter",
        dataClassification: "candidate_data",
        policyVersion: "cloud-routing-v1",
        content: null,
        droppedUnsupported: 0,
        editedText: null,
        queuedAt: at,
        startedAt: null,
        completedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      rows.set(record.id, record);
      order.set(record.id, order.size);
      return { kind: "created", record: { ...record } };
    },

    async findForUser(userId, draftId) {
      const row = scoped(userId, draftId);
      return row ? { ...row } : null;
    },

    async latestForJob(userId, jobId) {
      const result = {} as Record<DraftKind, KindRuns>;
      for (const kind of DRAFT_KINDS) {
        const mine = [...rows.values()]
          .filter((row) => row.userId === userId && row.jobId === jobId && row.kind === kind)
          .sort(
            (a, b) =>
              b.createdAt.getTime() - a.createdAt.getTime() ||
              (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0),
          );
        result[kind] = {
          latest: mine[0] ? { ...mine[0] } : null,
          latestCompleted: mine.find((row) => row.status === "completed")
            ? { ...mine.find((row) => row.status === "completed")! }
            : null,
        };
      }
      return result;
    },

    async claim(userId, draftId, { reclaimBefore }) {
      const row = scoped(userId, draftId);
      if (!row) return null;
      const claimable =
        row.status === "pending" ||
        (row.status === "processing" && row.updatedAt.getTime() < reclaimBefore.getTime());
      if (!claimable) return null;
      return touch(row, { status: "processing", attempts: row.attempts + 1, startedAt: now() });
    },

    async release(userId, draftId, attempt) {
      const row = scoped(userId, draftId);
      if (!row || row.status !== "processing" || row.attempts !== attempt) return null;
      return touch(row, { status: "pending" });
    },

    async complete(userId, draftId, result) {
      const row = scoped(userId, draftId);
      if (!row || row.status !== "processing") return null;
      return touch(row, {
        status: "completed",
        sourceAnalysisId: result.sourceAnalysisId,
        inputHash: result.inputHash,
        promptVersion: result.promptVersion,
        provider: result.provider,
        model: result.model,
        content: result.content,
        droppedUnsupported: result.droppedUnsupported,
        completedAt: now(),
      });
    },

    async fail(userId, draftId, code: FailureCode) {
      const row = scoped(userId, draftId);
      if (!row || !(ACTIVE_STATUSES as readonly string[]).includes(row.status)) return null;
      return touch(row, { status: "failed", failureCode: code });
    },

    async saveEdit(userId, draftId, text) {
      const row = scoped(userId, draftId);
      if (!row || row.status !== "completed") return null;
      return touch(row, { editedText: text });
    },

    async listStale({ pendingBefore, processingBefore, limit }) {
      return [...rows.values()]
        .filter(
          (row) =>
            (row.status === "pending" && row.updatedAt < pendingBefore) ||
            (row.status === "processing" && row.updatedAt < processingBefore),
        )
        .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
        .slice(0, limit)
        .map((row) => ({
          id: row.id,
          userId: row.userId,
          status: row.status as "pending" | "processing",
          attempts: row.attempts,
        }));
    },

    async failIfStale(userId, draftId, code, unchangedSince) {
      const row = scoped(userId, draftId);
      if (
        !row ||
        !(ACTIVE_STATUSES as readonly string[]).includes(row.status) ||
        row.updatedAt >= unchangedSince
      ) {
        return null;
      }
      return touch(row, { status: "failed", failureCode: code });
    },
  };

  return { repository, rows };
}
