import { afterEach, describe, expect, it, vi } from "vitest";
import { createRefreshController } from "./refresh-controller";

describe("refresh controller", () => {
  afterEach(() => vi.useRealTimers());

  it("bounds polling and can recover through a manual status check", () => {
    vi.useFakeTimers();
    let refreshes = 0;
    let timeouts = 0;
    const controller = createRefreshController({
      intervalMs: 20,
      maxDurationMs: 60,
      refresh: () => refreshes++,
      onTimeout: () => timeouts++,
    });

    controller.start();
    vi.advanceTimersByTime(20);
    expect(refreshes).toBe(1);
    controller.markRefreshComplete();
    vi.advanceTimersByTime(40);
    expect(refreshes).toBe(2);
    expect(timeouts).toBe(1);

    controller.checkNow();
    expect(refreshes).toBe(3);
    controller.markRefreshComplete();
    vi.advanceTimersByTime(60);
    expect(timeouts).toBe(2);
  });

  it("does not overlap refreshes", () => {
    vi.useFakeTimers();
    let refreshes = 0;
    const controller = createRefreshController({
      intervalMs: 10,
      maxDurationMs: 100,
      refresh: () => refreshes++,
      onTimeout: vi.fn(),
    });

    controller.start();
    vi.advanceTimersByTime(10);
    vi.advanceTimersByTime(50);
    expect(refreshes).toBe(1);
    controller.markRefreshComplete();
    vi.advanceTimersByTime(10);
    expect(refreshes).toBe(2);
  });

  it("uses the existing backoff policy without exceeding the timeout", () => {
    vi.useFakeTimers();
    let refreshes = 0;
    const controller = createRefreshController({
      intervalMs: 20,
      maxDurationMs: 100,
      nextDelayMs: (elapsed) => (elapsed < 20 ? 10 : 30),
      refresh: () => refreshes++,
      onTimeout: vi.fn(),
    });

    controller.start();
    vi.advanceTimersByTime(10);
    expect(refreshes).toBe(1);
    controller.markRefreshComplete();
    vi.advanceTimersByTime(30);
    expect(refreshes).toBe(2);
  });

  it("suspends while hidden and resumes with one safe check", () => {
    vi.useFakeTimers();
    let refreshes = 0;
    const controller = createRefreshController({
      intervalMs: 20,
      maxDurationMs: 100,
      refresh: () => refreshes++,
      onTimeout: vi.fn(),
    });

    controller.setVisible(false);
    controller.start();
    vi.advanceTimersByTime(50);
    expect(refreshes).toBe(0);

    controller.setVisible(true);
    expect(refreshes).toBe(1);
    controller.markRefreshComplete();
    vi.advanceTimersByTime(20);
    expect(refreshes).toBe(2);
  });

  it("cleans up timers and stops terminal polling", () => {
    vi.useFakeTimers();
    let refreshes = 0;
    let timeouts = 0;
    const controller = createRefreshController({
      intervalMs: 10,
      maxDurationMs: 50,
      refresh: () => refreshes++,
      onTimeout: () => timeouts++,
    });

    controller.start();
    controller.stop();
    vi.advanceTimersByTime(100);
    expect(refreshes).toBe(0);
    expect(timeouts).toBe(0);

    controller.start();
    vi.advanceTimersByTime(10);
    expect(refreshes).toBe(1);
    controller.stop();
    vi.advanceTimersByTime(100);
    expect(refreshes).toBe(1);
    expect(timeouts).toBe(0);
  });
});
