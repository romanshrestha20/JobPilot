"use client";

import { BoundedRefreshPoller } from "@/components/polling/bounded-refresh-poller";

/**
 * Renders nothing. While a CV is being checked or read it refreshes the page every 4 seconds
 * (paused while the tab is hidden), for at most 10 minutes. The page stops rendering it when no
 * CV is active.
 */
export function CvPoller({ active }: { active: boolean }) {
  return (
    <BoundedRefreshPoller
      active={active}
      intervalMs={4_000}
      maxDurationMs={10 * 60_000}
      timeoutMessage="CV processing is taking longer than expected. Check its status manually."
    />
  );
}
