import { randomUUID } from "node:crypto";
import { StorageError, type StorageProvider } from "@/lib/storage/types";
import { type Logger, log as defaultLogger } from "@/lib/log";
import { checkUploadedFile, displayFileName } from "../domain/file-type";
import type { CvDocumentRepository } from "../repository";
import type { ProviderSnapshot } from "@/lib/ai/provider-snapshot";
import type { CvQueue } from "./cv-queue";
import { type CvDocumentDto, toCvDocumentDto } from "./dto";

export type UploadInput = {
  fileName: string;
  declaredType: string;
  bytes: Uint8Array;
  /** The unticked consent box on the form; must be exactly true. */
  consent: boolean;
};

export type UploadResult =
  | { ok: true; document: CvDocumentDto }
  | {
      ok: false;
      reason:
        | "not_configured"
        | "consent_required"
        | "unsupported_file"
        | "too_large"
        | "empty_file"
        | "storage_unavailable"
        | "enqueue_failed";
    };

export type UploadDeps = {
  repository: CvDocumentRepository;
  /** Null when no storage is configured: CV import is switched off. */
  storage: StorageProvider | null;
  queue: CvQueue;
  newId?: () => string;
  logger?: Logger;
  snapshot?: ProviderSnapshot | null;
};

/**
 * The web half of CV import (ADR 0017): check the file, record it, store it privately and hand
 * its id to the worker. It never parses the file or calls a model. The row is written before the
 * file, so a crash leaves a row the worker fails as `file_missing`, never an unowned file.
 */
export function createCvUploadService(deps: UploadDeps) {
  const { repository, storage, queue } = deps;
  const newId = deps.newId ?? randomUUID;
  const logger = deps.logger ?? defaultLogger;

  return {
    async uploadMyCv(user: { id: string }, input: UploadInput): Promise<UploadResult> {
      if (!storage) return { ok: false, reason: "not_configured" };
      if (input.consent !== true) return { ok: false, reason: "consent_required" };
      const check = checkUploadedFile(input);
      if (!check.ok) return { ok: false, reason: check.code };

      const id = newId();
      const storageKey = `cv/${user.id}/${id}`;
      const created = await repository.createPending(user.id, {
        id,
        fileKind: check.kind,
        displayName: displayFileName(input.fileName),
        sizeBytes: input.bytes.byteLength,
        storageKey,
        provider: deps.snapshot?.provider,
        requestedTask: deps.snapshot?.task,
        dataClassification: deps.snapshot?.dataClassification,
        policyVersion: deps.snapshot?.policyVersion,
      });
      if (created.kind !== "created") return { ok: false, reason: created.kind };

      try {
        await storage.put(storageKey, input.bytes, check.mediaType);
      } catch (error) {
        // A provider can fail after creating an object. A rejected request was not accepted by
        // the provider, so it has no object; other failures need a compensating delete, and the
        // row is retained only when that cleanup also fails so the worker can retry the purge.
        let fileDeleted = error instanceof StorageError && error.reason === "rejected";
        try {
          await storage.delete(storageKey);
          fileDeleted = true;
        } catch {
          // The failed row remains due immediately for the recovery sweep.
        }
        const row = await repository.end(user.id, id, "storage_unavailable", { fileDeleted });
        if (fileDeleted && row) await repository.delete(user.id, id);
        logger.warn({
          event: "cv.upload_failed",
          code: error instanceof StorageError ? `storage_${error.reason}` : "storage_unavailable",
          userId: user.id,
        });
        return { ok: false, reason: "storage_unavailable" };
      }

      try {
        await queue.enqueue({ documentId: id, userId: user.id });
      } catch {
        let fileDeleted = true;
        try {
          await storage.delete(storageKey);
        } catch {
          fileDeleted = false;
        }
        const row = await repository.end(user.id, id, "enqueue_failed", { fileDeleted });
        if (fileDeleted && row) await repository.delete(user.id, id);
        logger.warn({ event: "cv.upload_failed", code: "enqueue_failed", userId: user.id });
        return { ok: false, reason: "enqueue_failed" };
      }

      logger.info({ event: "cv.uploaded", userId: user.id, cvId: id });
      return { ok: true, document: toCvDocumentDto(created.record) };
    },
  };
}
