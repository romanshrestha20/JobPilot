import { describe, expect, it, vi } from "vitest";
import { createMemoryDraftRepository } from "../memory-repository.testkit";
import {
  ABANDONED_PENDING_SECONDS,
  DRAFT_MAX_ATTEMPTS,
  STALE_PENDING_SECONDS,
  staleProcessingSeconds,
} from "../domain/processing-policy";
import { createStaleRecovery } from "./recover-stale";

const JOB = "11111111-1111-4111-8111-111111111111";
const T0 = new Date("2026-10-18T10:00:00Z");
const after = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function setup() {
  let clock = T0;
  const { repository, rows } = createMemoryDraftRepository(() => clock);
  const queue = { enqueue: vi.fn(async () => undefined) };
  const logger = { info() {}, warn() {}, error() {} };
  const recovery = (llmTimeoutMs = 60_000) =>
    createStaleRecovery({ repository, queue, llmTimeoutMs, now: () => clock, logger });
  return {
    repository,
    rows,
    queue,
    recovery,
    advance: (seconds: number) => {
      clock = after(seconds);
    },
  };
}

async function newRun(ctx: ReturnType<typeof setup>, userId = "user-alice") {
  const outcome = await ctx.repository.createPendingForUser(userId, JOB, {
    kind: "cv_tailoring",
    dailyLimit: 100,
  });
  if (outcome.kind !== "created") throw new Error("setup");
  return outcome.record.id;
}

describe("draft stale recovery", () => {
  it("leaves recent runs alone", async () => {
    const ctx = setup();
    await newRun(ctx);
    ctx.advance(30);
    expect(await ctx.recovery().recover()).toEqual({ reenqueued: 0, failed: 0, skipped: 0 });
  });

  it("sends a pending run that lost its queue job to the queue again, with ids only", async () => {
    const ctx = setup();
    const id = await newRun(ctx);
    ctx.advance(STALE_PENDING_SECONDS + 5);
    expect(await ctx.recovery().recover()).toEqual({ reenqueued: 1, failed: 0, skipped: 0 });
    expect(ctx.queue.enqueue).toHaveBeenCalledWith({ draftId: id, userId: "user-alice" });
  });

  it("fails a run that has been pending far too long, so the user can ask again", async () => {
    const ctx = setup();
    const id = await newRun(ctx);
    ctx.advance(ABANDONED_PENDING_SECONDS + 5);
    expect(await ctx.recovery().recover()).toMatchObject({ failed: 1, reenqueued: 0 });
    expect(ctx.rows.get(id)).toMatchObject({ status: "failed", failureCode: "enqueue_failed" });
  });

  it("re-enqueues a dead worker's run while attempts remain, and fails it when none do", async () => {
    const ctx = setup();
    const first = await newRun(ctx);
    const second = await newRun(ctx, "user-bob");
    await ctx.repository.claim("user-alice", first, { reclaimBefore: new Date(0) });
    await ctx.repository.claim("user-bob", second, { reclaimBefore: new Date(0) });
    ctx.rows.get(second)!.attempts = DRAFT_MAX_ATTEMPTS;

    ctx.advance(staleProcessingSeconds(60_000) + 5);
    expect(await ctx.recovery().recover()).toEqual({ reenqueued: 1, failed: 1, skipped: 0 });
    expect(ctx.queue.enqueue).toHaveBeenCalledWith({ draftId: first, userId: "user-alice" });
    expect(ctx.rows.get(second)).toMatchObject({
      status: "failed",
      failureCode: "retries_exhausted",
    });
  });

  it("keeps going when the queue is down", async () => {
    const ctx = setup();
    await newRun(ctx);
    ctx.queue.enqueue.mockRejectedValueOnce(new Error("down"));
    ctx.advance(STALE_PENDING_SECONDS + 5);
    expect(await ctx.recovery().recover()).toEqual({ reenqueued: 0, failed: 0, skipped: 1 });
  });
});
