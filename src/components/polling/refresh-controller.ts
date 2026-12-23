export type RefreshController = {
  start(): void;
  stop(): void;
  checkNow(): void;
  markRefreshComplete(): void;
  setVisible(visible: boolean): void;
};

export type RefreshControllerOptions = {
  intervalMs: number;
  maxDurationMs: number;
  nextDelayMs?: (elapsedMs: number) => number | null;
  now?: () => number;
  refresh: () => void;
  onTimeout: () => void;
};

/**
 * Owns one bounded, visibility-aware refresh loop. The caller must mark a refresh complete after
 * its transition settles; that lock prevents a slow server render from being overlapped.
 */
export function createRefreshController(options: RefreshControllerOptions): RefreshController {
  const now = options.now ?? Date.now;
  let active = false;
  let visible = true;
  let timedOut = false;
  let refreshing = false;
  let startedAt = 0;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const clearPollTimer = () => {
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    pollTimer = undefined;
  };

  const clearTimeoutTimer = () => {
    if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
    timeoutTimer = undefined;
  };

  const timeout = () => {
    if (!active || timedOut) return;
    timedOut = true;
    refreshing = false;
    clearPollTimer();
    clearTimeoutTimer();
    options.onTimeout();
  };

  const schedule = () => {
    clearPollTimer();
    if (!active || timedOut || !visible) return;

    const remaining = options.maxDurationMs - (now() - startedAt);
    if (remaining <= 0) {
      timeout();
      return;
    }

    const delay = options.nextDelayMs?.(now() - startedAt) ?? options.intervalMs;
    if (delay === null) {
      timeout();
      return;
    }

    pollTimer = setTimeout(
      () => {
        pollTimer = undefined;
        if (!active || timedOut || !visible) return;
        if (!refreshing) {
          refreshing = true;
          options.refresh();
        }
        schedule();
      },
      Math.min(delay, remaining),
    );
  };

  const requestRefresh = () => {
    if (!active || timedOut || !visible || refreshing) return;
    refreshing = true;
    options.refresh();
    schedule();
  };

  return {
    start() {
      active = true;
      timedOut = false;
      refreshing = false;
      startedAt = now();
      clearPollTimer();
      clearTimeoutTimer();
      timeoutTimer = setTimeout(timeout, options.maxDurationMs);
      schedule();
    },
    stop() {
      active = false;
      refreshing = false;
      clearPollTimer();
      clearTimeoutTimer();
    },
    checkNow() {
      if (!active) return;
      timedOut = false;
      refreshing = false;
      startedAt = now();
      clearTimeoutTimer();
      timeoutTimer = setTimeout(timeout, options.maxDurationMs);
      requestRefresh();
      schedule();
    },
    markRefreshComplete() {
      refreshing = false;
    },
    setVisible(nextVisible) {
      visible = nextVisible;
      if (!visible) {
        clearPollTimer();
        return;
      }
      if (!active || timedOut) return;
      requestRefresh();
      schedule();
    },
  };
}
