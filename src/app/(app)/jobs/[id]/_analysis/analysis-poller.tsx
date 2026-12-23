"use client";

import { BoundedRefreshPoller } from "@/components/polling/bounded-refresh-poller";
import { nextPollDelay, POLL_GIVE_UP_MS } from "./polling";

/**
 * Renders nothing. While an analysis is queued or running it re-renders the page from the server
 * on a schedule, so the panel moves to its next state without a reload. It pauses while the tab
 * is hidden and stops when the panel stops rendering it (the run finished) or after the give-up
 * time.
 */
export function AnalysisPoller({ active }: { active: boolean }) {
  return (
    <BoundedRefreshPoller
      active={active}
      intervalMs={2_000}
      maxDurationMs={POLL_GIVE_UP_MS}
      nextDelayMs={nextPollDelay}
      timeoutMessage="This analysis is taking longer than expected. Check its status manually."
    />
  );
}
