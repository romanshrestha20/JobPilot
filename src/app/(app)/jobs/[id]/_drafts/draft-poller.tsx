"use client";

import { BoundedRefreshPoller } from "@/components/polling/bounded-refresh-poller";
import { nextPollDelay, POLL_GIVE_UP_MS } from "../_analysis/polling";

/**
 * Renders nothing. While a draft is queued or running it re-renders the page from the server on
 * a schedule, so ownership and state always come from the database. It pauses while the tab is
 * hidden and stops when the panel stops rendering it.
 */
export function DraftPoller({ active }: { active: boolean }) {
  return (
    <BoundedRefreshPoller
      active={active}
      intervalMs={2_000}
      maxDurationMs={POLL_GIVE_UP_MS}
      nextDelayMs={nextPollDelay}
      timeoutMessage="These drafts are taking longer than expected. Check their status manually."
    />
  );
}
