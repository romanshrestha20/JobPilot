import { safeErrorCode } from "@/lib/db-error";
import type { JobHandlerContext, QueueSettings } from "@/lib/queue";
import type { Logger } from "@/lib/log";

/** The slice of the worker queue this loop needs; a fake stands in for it in tests. */
export interface WorkerQueuePort {
  start(): Promise<void>;
  ensureQueue(name: string, settings: QueueSettings): Promise<void>;
  work(
    name: string,
    options: { concurrency: number; pollingIntervalSeconds: number },
    handler: (payload: unknown, context: JobHandlerContext) => Promise<void>,
  ): Promise<void>;
  stop(timeoutMs: number): Promise<void>;
}

/** Thrown to make the queue deliver the job again. Its message is fixed and carries no data. */
export class RetryDelivery extends Error {
  constructor() {
    super("Analysis will be retried.");
    this.name = "RetryDelivery";
  }
}

/**
 * What the queue sees when the use case throws. pg-boss stores a failed job's error message and
 * stack in its own table, so the original error (a database error carries SQL parameters, the
 * failing row and job text) must never reach it. The code is a log-safe label from
 * `safeErrorCode`: `db_23505`, `unexpected_TypeError`. Throwing still asks the queue to retry,
 * exactly as before.
 */
export class HandlerFailure extends Error {
  readonly code: string;
  constructor(code: string, subject = "Analysis") {
    super(`${subject} handler failed (${code}).`);
    this.name = "HandlerFailure";
    this.code = code;
  }
}

/** Another queue the same process serves, with its own use case and recovery (job drafts). */
export type AdditionalQueue = {
  /** Prefix of its log events and the subject of its failure message, e.g. "draft". */
  label: string;
  queueName: string;
  queueSettings: QueueSettings;
  processor: { process(payload: unknown): Promise<{ kind: string }> };
  recovery: { recover(): Promise<unknown> };
};

export type AnalysisWorkerDeps = {
  queue: WorkerQueuePort;
  queueName: string;
  queueSettings: QueueSettings;
  processor: { process(payload: unknown): Promise<{ kind: string }> };
  recovery: { recover(): Promise<unknown> };
  additional?: AdditionalQueue[];
  logger: Logger;
  concurrency?: number;
  recoveryIntervalMs?: number;
  shutdownTimeoutMs?: number;
};

/**
 * The long-running part of the worker process: registers the queue handler and runs the
 * stale-run recovery on a timer. Everything it needs is passed in, so it never reads
 * configuration or opens a connection of its own.
 */
export function createAnalysisWorker(deps: AnalysisWorkerDeps) {
  const { queue, queueName, queueSettings, processor, recovery, logger } = deps;
  const recoveryIntervalMs = deps.recoveryIntervalMs ?? 60_000;
  const shutdownTimeoutMs = deps.shutdownTimeoutMs ?? 30_000;
  let timer: ReturnType<typeof setInterval> | undefined;
  let sweeping = false;

  const queues: AdditionalQueue[] = [
    { label: "analysis", queueName, queueSettings, processor, recovery },
    ...(deps.additional ?? []),
  ];

  async function sweep() {
    // One pass at a time: a slow pass must not stack up behind itself.
    if (sweeping) return;
    sweeping = true;
    try {
      for (const entry of queues) {
        try {
          await entry.recovery.recover();
        } catch {
          logger.error({ event: `${entry.label}.recovery_failed`, code: "recovery_failed" });
        }
      }
    } finally {
      sweeping = false;
    }
  }

  return {
    async start() {
      await queue.start();
      for (const entry of queues) {
        await queue.ensureQueue(entry.queueName, entry.queueSettings);
        const subject = entry.label.charAt(0).toUpperCase() + entry.label.slice(1);
        await queue.work(
          entry.queueName,
          { concurrency: deps.concurrency ?? 1, pollingIntervalSeconds: 2 },
          async (payload) => {
            let outcome: { kind: string };
            try {
              outcome = await entry.processor.process(payload);
            } catch (error) {
              const code = safeErrorCode(error);
              logger.error({ event: `${entry.label}.handler_failed`, code });
              throw new HandlerFailure(code, subject);
            }
            if (outcome.kind === "retry") throw new RetryDelivery();
          },
        );
      }
      await sweep();
      timer = setInterval(() => void sweep(), recoveryIntervalMs);
      logger.info({ event: "worker.started" });
    },

    /** Stops the timer, then lets running handlers finish (up to the timeout) before closing. */
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await queue.stop(shutdownTimeoutMs);
      logger.info({ event: "worker.stopped" });
    },

    /** Exposed for tests. */
    sweep,
  };
}

export type AnalysisWorker = ReturnType<typeof createAnalysisWorker>;
