import "server-only";

// Public surface of job drafts. The pure parts take their dependencies as arguments; the worker
// and the web composition root bind a database, the sources and a queue.
export { createDraftRepository } from "./repository";
export type { DraftRepository } from "./repository";
export { createDraftService } from "./application/draft-service";
export type {
  DraftDto,
  DraftService,
  DraftsView,
  KindView,
  RequestDraftResult,
  SaveEditResult,
} from "./application/draft-service";
export { DRAFT_QUEUE_NAME, createDraftQueue, draftPayloadSchema } from "./application/draft-queue";
export type { QueueSender } from "./application/draft-queue";
export { createDraftProcessor } from "./application/process-draft";
export type { DraftProcessor, ProcessOutcome } from "./application/process-draft";
export { createStaleRecovery } from "./application/recover-stale";
export type { RecoveryResult, StaleRecovery } from "./application/recover-stale";
export type { DraftQueue, DraftSources, ModelAvailability } from "./application/ports";
export { createDraftSources, findSkillKeys } from "./sources";
export {
  DRAFT_RETRY_DELAY_MAX_SECONDS,
  DRAFT_RETRY_DELAY_SECONDS,
  DRAFT_RETRY_LIMIT,
  draftExpireInSeconds,
} from "./domain/processing-policy";
export {
  DRAFT_KINDS,
  DRAFT_KIND_LABELS,
  EDITED_TEXT_MAX,
  userCanRetry,
} from "./domain/draft-state";
export type { DraftKind, DraftStatus, FailureCode } from "./domain/draft-state";
export type { CoverContent, CvContent, DraftContent } from "./domain/output";
