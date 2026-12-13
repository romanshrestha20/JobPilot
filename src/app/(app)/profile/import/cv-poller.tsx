"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";

/**
 * Renders nothing. While a CV is being checked or read it refreshes the page every 4 seconds
 * (paused while the tab is hidden), for at most 10 minutes. The page stops rendering it when no
 * CV is active.
 */
export function CvPoller() {
  const router = useRouter();
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > 10 * 60_000) return clearInterval(timer);
      if (!document.hidden) startTransition(() => router.refresh());
    }, 4000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
