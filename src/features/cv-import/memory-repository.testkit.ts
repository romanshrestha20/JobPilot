import { ACTIVE_STATUSES, RETENTION_DAYS, isRejection } from "./domain/document-state";
import type { CvDocumentRecord, CvDocumentRepository } from "./repository";

/**
 * The repository's contract in memory, for unit tests: same ownership rule (every lookup by user
 * and id), same conditional transitions. `audit` collects what the real one writes to
 * `audit_event` in the same transaction.
 */
export function createMemoryCvRepository(options: { now?: () => Date } = {}) {
  const now = options.now ?? (() => new Date());
  const rows: CvDocumentRecord[] = [];
  const audit: { userId: string; event: string; subjectId?: string; at: Date }[] = [];
  const days = (n: number) => new Date(now().getTime() + n * 86_400_000);
  const find = (userId: string, id: string) => rows.find((r) => r.id === id && r.userId === userId);
  const update = (row: CvDocumentRecord | undefined, patch: Partial<CvDocumentRecord>) => {
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: now() });
    return { ...row };
  };

  const repository: CvDocumentRepository = {
    async createPending(userId, doc, { maxStored, maxPerDay }) {
      if (rows.filter((r) => r.userId === userId).length >= maxStored)
        return { kind: "too_many_stored" };
      const dayAgo = now().getTime() - 86_400_000;
      const uploads = audit.filter(
        (a) => a.userId === userId && a.event === "cv.uploaded" && a.at.getTime() > dayAgo,
      ).length;
      if (uploads >= maxPerDay) return { kind: "daily_limit" };
      const record: CvDocumentRecord = {
        ...doc,
        userId,
        status: "pending",
        failureCode: null,
        extractedText: null,
        proposal: null,
        promptVersion: null,
        model: null,
        attempts: 0,
        reviewOutcome: null,
        consentedAt: now(),
        readyAt: null,
        reviewedAt: null,
        purgeAfter: null,
        createdAt: now(),
        updatedAt: now(),
      };
      rows.push(record);
      audit.push({ userId, event: "cv.uploaded", subjectId: doc.id, at: now() });
      return { kind: "created", record: { ...record } };
    },
    async findForUser(userId, id) {
      const row = find(userId, id);
      return row ? { ...row } : null;
    },
    async listForUser(userId, limit) {
      return rows
        .filter((r) => r.userId === userId)
        .slice(0, limit)
        .map((r) => ({ ...r }));
    },
    async claim(userId, id, { reclaimBefore }) {
      const row = find(userId, id);
      const claimable =
        row &&
        (row.status === "pending" ||
          ((row.status === "scanning" || row.status === "extracting") &&
            row.updatedAt < reclaimBefore));
      return claimable ? update(row, { status: "scanning", attempts: row.attempts + 1 }) : null;
    },
    async markExtracting(userId, id, text) {
      const row = find(userId, id);
      return row?.status === "scanning"
        ? update(row, { status: "extracting", extractedText: text })
        : null;
    },
    async release(userId, id, attempt) {
      const row = find(userId, id);
      return row &&
        (row.status === "scanning" || row.status === "extracting") &&
        row.attempts === attempt
        ? update(row, { status: "pending" })
        : null;
    },
    async complete(userId, id, result) {
      const row = find(userId, id);
      if (row?.status !== "extracting") return null;
      audit.push({ userId, event: "cv.ready", subjectId: id, at: now() });
      return update(row, {
        status: "ready",
        proposal: result.proposal,
        promptVersion: result.promptVersion,
        model: result.model,
        readyAt: now(),
        purgeAfter: days(RETENTION_DAYS),
      });
    },
    async end(userId, id, code, { fileDeleted }) {
      const row = find(userId, id);
      if (!row || !(ACTIVE_STATUSES as readonly string[]).includes(row.status)) return null;
      if (isRejection(code)) audit.push({ userId, event: "cv.rejected", subjectId: id, at: now() });
      return update(row, {
        status: isRejection(code) ? "rejected" : "failed",
        failureCode: code,
        ...(fileDeleted ? { storageKey: null } : {}),
        extractedText: null,
        purgeAfter: fileDeleted ? days(RETENTION_DAYS) : now(),
      });
    },
    async markReviewed(userId, id, outcome) {
      const row = find(userId, id);
      if (row?.status !== "ready" || row.reviewedAt || !row.proposal) return null;
      if (outcome === "dismissed") {
        audit.push({ userId, event: "cv.dismissed", subjectId: id, at: now() });
      }
      return update(row, {
        reviewOutcome: outcome,
        reviewedAt: now(),
        purgeAfter: days(RETENTION_DAYS),
      });
    },
    async reopenReview(userId, id) {
      const row = find(userId, id);
      if (row?.reviewOutcome !== "applied") return false;
      update(row, { reviewOutcome: null, reviewedAt: null });
      return true;
    },
    async delete(userId, id) {
      const index = rows.findIndex((r) => r.id === id && r.userId === userId);
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
    async listStale({ pendingBefore, activeBefore, limit }) {
      return rows
        .filter(
          (r) =>
            (r.status === "pending" && r.updatedAt < pendingBefore) ||
            ((r.status === "scanning" || r.status === "extracting") && r.updatedAt < activeBefore),
        )
        .slice(0, limit)
        .map(({ id, userId, status, attempts, updatedAt, storageKey }) => ({
          id,
          userId,
          status,
          attempts,
          updatedAt,
          storageKey,
        }));
    },
    async listDueForPurge(at, limit) {
      return rows
        .filter((r) => r.purgeAfter !== null && r.purgeAfter < at)
        .slice(0, limit)
        .map(({ id, userId, storageKey }) => ({ id, userId, storageKey }));
    },
  };
  return { repository, rows, audit };
}

/** Storage in memory, with switches to make it fail. */
export function createMemoryStorage() {
  const objects = new Map<string, Uint8Array>();
  const state = { failPut: false, failGet: false, failDelete: false };
  return {
    objects,
    state,
    storage: {
      name: "local" as const,
      async put(key: string, body: Uint8Array) {
        if (state.failPut) throw new Error("put failed");
        objects.set(key, body);
      },
      async get(key: string) {
        if (state.failGet) throw new Error("get failed");
        return objects.get(key) ?? null;
      },
      async delete(key: string) {
        if (state.failDelete) throw new Error("delete failed");
        objects.delete(key);
      },
    },
  };
}
