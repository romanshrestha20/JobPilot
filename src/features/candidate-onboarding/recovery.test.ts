import { describe, expect, it, vi } from "vitest";
import { createOnboardingRecovery } from "./recovery";

const payload = {
  turnId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  userId: "user_a",
};

describe("onboarding stale-turn recovery", () => {
  it("reenqueues stale turns and reports terminal failures", async () => {
    const repository = {
      recoverStaleTurns: vi.fn(async () => ({ requeue: [payload], failed: 1 })),
    };
    const enqueue = vi.fn(async () => undefined);
    const recovery = createOnboardingRecovery({
      repository: repository as never,
      queue: { enqueue },
      staleAfterMs: 90_000,
      now: () => new Date("2026-12-18T12:00:00Z"),
    });

    await expect(recovery.recover()).resolves.toEqual({ reenqueued: 1, failed: 1 });
    expect(repository.recoverStaleTurns).toHaveBeenCalledWith(new Date("2026-12-18T11:58:30Z"), 3);
    expect(enqueue).toHaveBeenCalledWith(payload);
  });

  it("keeps recovery bounded when queue submission fails", async () => {
    const repository = {
      recoverStaleTurns: vi.fn(async () => ({ requeue: [payload], failed: 0 })),
    };
    const recovery = createOnboardingRecovery({
      repository: repository as never,
      queue: { enqueue: vi.fn(async () => Promise.reject(new Error("queue down"))) },
      staleAfterMs: 90_000,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await expect(recovery.recover()).resolves.toEqual({ reenqueued: 0, failed: 0 });
  });
});
