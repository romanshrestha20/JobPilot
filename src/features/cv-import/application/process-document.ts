import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway, AiResult } from "@/lib/ai/types";
import { type Logger, log as defaultLogger } from "@/lib/log";
import { type MalwareScanner, ScanUnavailableError } from "@/lib/malware-scan";
import type { StorageProvider } from "@/lib/storage/types";
import {
  CV_LIMITS,
  CV_MAX_ATTEMPTS,
  type CvErrorCode,
  isRetryable,
} from "../domain/document-state";
import type { CvFileKind } from "../domain/file-type";
import { groundExtraction } from "../domain/grounding";
import { extractionOutputSchema, isEmptyProposal, type ExtractionOutput } from "../domain/proposal";
import { CV_EXTRACTION_SYSTEM, CV_PROMPT_VERSION, buildCvExtractionPrompt } from "../domain/prompt";
import type { ParseResult } from "../parsing/types";
import type { CvDocumentRepository } from "../repository";
import { type CvPayload, cvPayloadSchema } from "./cv-queue";

export type CvProcessOutcome =
  | { kind: "completed" }
  | { kind: "ended"; code: CvErrorCode }
  | { kind: "skipped"; reason: "invalid_payload" | "not_found" | "not_claimable" | "lost_race" }
  | { kind: "retry"; code: CvErrorCode };

export type CvProcessorDeps = {
  repository: CvDocumentRepository;
  storage: StorageProvider;
  scanner: MalwareScanner;
  parse: (kind: CvFileKind, bytes: Uint8Array) => Promise<ParseResult>;
  /** The task-selected gateway; authorization runs before any CV text is parsed. */
  getGateway: (task?: "extract_cv_profile") => AiGateway;
  /** Checked before parsing so revoked or missing consent cannot expose CV text to a model. */
  authorizeCandidateData?: (userId: string, task: "extract_cv_profile") => Promise<void>;
  /** How long a scanning or extracting claim may sit before another delivery may take it over. */
  reclaimAfterMs: number;
  maxAttempts?: number;
  now?: () => Date;
  logger?: Logger;
};

/**
 * The worker use case for one uploaded CV (ADR 0017). Order is the safety argument:
 *
 * 1. the payload (ids only) is validated and the row is claimed as its owner;
 * 2. the file is read from private storage and scanned before anything parses it; an infected
 *    file is deleted at once;
 * 3. the local-only gateway is obtained before any text exists; if the model is not verified
 *    local, nothing is parsed or sent;
 * 4. the file is parsed in a bounded thread, the text stored, and one model call made;
 * 5. the answer is validated, then grounded in the text by code, and stored as suggestions.
 *
 * Every write is a conditional transition, so a second delivery changes nothing. Transient
 * failures go back to the queue while attempts remain. No file name, text, prompt or answer is
 * logged.
 */
export function createCvProcessor(deps: CvProcessorDeps) {
  const { repository, storage, scanner, parse, getGateway } = deps;
  const maxAttempts = deps.maxAttempts ?? CV_MAX_ATTEMPTS;
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? defaultLogger;

  return {
    async process(rawPayload: unknown): Promise<CvProcessOutcome> {
      const payload = cvPayloadSchema.safeParse(rawPayload);
      if (!payload.success) {
        logger.warn({ event: "cv.invalid_payload" });
        return { kind: "skipped", reason: "invalid_payload" };
      }
      const { documentId, userId }: CvPayload = payload.data;
      const existing = await repository.findForUser(userId, documentId);
      if (!existing) return { kind: "skipped", reason: "not_found" };

      const claimed = await repository.claim(userId, documentId, {
        reclaimBefore: new Date(now().getTime() - deps.reclaimAfterMs),
      });
      if (!claimed) return { kind: "skipped", reason: "not_claimable" };
      const attempt = claimed.attempts;
      const ids = { userId, cvId: documentId, attempt };
      const key = claimed.storageKey;

      /** Ends the document; the stored file goes with it unless deleting it fails. */
      const end = async (code: CvErrorCode): Promise<CvProcessOutcome> => {
        let fileDeleted = key === null;
        if (key !== null) {
          try {
            await storage.delete(key);
            fileDeleted = true;
          } catch {
            logger.warn({ event: "cv.file_delete_deferred", code: "storage_unavailable", ...ids });
          }
        }
        const row = await repository.end(userId, documentId, code, { fileDeleted });
        if (!row) return { kind: "skipped", reason: "lost_race" };
        logger.warn({ event: "cv.ended", code, ...ids });
        return { kind: "ended", code };
      };
      const retryOrEnd = async (code: CvErrorCode): Promise<CvProcessOutcome> => {
        if (isRetryable(code) && attempt < maxAttempts) {
          const released = await repository.release(userId, documentId, attempt);
          if (!released) return { kind: "skipped", reason: "lost_race" };
          logger.warn({ event: "cv.retry", code, ...ids });
          return { kind: "retry", code };
        }
        return end(code);
      };

      if (attempt > maxAttempts) return end("retries_exhausted");
      if (key === null) return end("file_missing");

      // 1. The file, then the scan: nothing reads its content before the scanner has.
      let bytes: Uint8Array | null;
      try {
        bytes = await storage.get(key, CV_LIMITS.maxBytes);
      } catch {
        return retryOrEnd("storage_unavailable");
      }
      if (bytes === null) return end("file_missing");
      try {
        if ((await scanner.scan(bytes)) === "infected") return end("malware_detected");
      } catch (error) {
        if (error instanceof ScanUnavailableError) return retryOrEnd("scan_unavailable");
        throw error;
      }

      // 2. Local-only before any text exists.
      let gateway: AiGateway;
      try {
        await deps.authorizeCandidateData?.(userId, "extract_cv_profile");
        gateway = getGateway("extract_cv_profile");
      } catch (error) {
        if (error instanceof LocalModelRequiredError) return end("local_only_required");
        if (error instanceof Error && error.message.startsWith("candidate_ai_")) {
          return end("local_only_required");
        }
        return retryOrEnd("extraction_failed");
      }

      // 3. Text, in a bounded parser.
      let parsed: ParseResult;
      try {
        parsed = await parse(claimed.fileKind as CvFileKind, bytes);
      } catch {
        // Parser failures are infrastructure failures, not terminally bad candidate files. The
        // queue may retry them while preserving the original upload and ownership boundary.
        return retryOrEnd("extraction_failed");
      }
      if (!parsed.ok) return end(parsed.code);
      if (!(await repository.markExtracting(userId, documentId, parsed.text))) {
        return { kind: "skipped", reason: "lost_race" };
      }

      // 4. One model call; the answer is validated by the gateway and grounded here.
      let result: AiResult<ExtractionOutput>;
      try {
        result = await gateway.generateStructured({
          task: "extract_cv_profile",
          system: CV_EXTRACTION_SYSTEM,
          user: buildCvExtractionPrompt(parsed.text),
          sourceText: parsed.text,
          schema: extractionOutputSchema,
          temperature: 0,
        });
      } catch {
        return retryOrEnd("extraction_failed");
      }
      // The worker authorization and gateway route jointly enforce the selected provider.
      if (
        !(["ollama", "gemini", "groq"] as const).includes(
          result.meta.provider as "ollama" | "gemini" | "groq",
        )
      ) {
        return end("local_only_required");
      }
      if (!result.ok) {
        if (result.code === "too_long") return end("too_much_text");
        return retryOrEnd(
          result.code === "invalid_output" ? "extraction_failed" : "model_unavailable",
        );
      }
      const proposal = groundExtraction(result.data, parsed.text);
      if (isEmptyProposal(proposal)) return end("nothing_found");

      const done = await repository.complete(userId, documentId, {
        proposal,
        promptVersion: CV_PROMPT_VERSION,
        provider: result.meta.provider,
        model: result.meta.model ?? "unknown",
      });
      if (!done) return { kind: "skipped", reason: "lost_race" };
      logger.info({
        event: "cv.ready",
        provider: result.meta.provider,
        promptVersion: CV_PROMPT_VERSION,
        durationMs: result.meta.latencyMs,
        droppedUnsupported: proposal.dropped,
        ...ids,
      });
      return { kind: "completed" };
    },
  };
}

export type CvProcessor = ReturnType<typeof createCvProcessor>;
