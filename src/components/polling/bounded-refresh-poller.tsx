"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { createRefreshController, type RefreshController } from "./refresh-controller";

export function BoundedRefreshPoller({
  active,
  intervalMs,
  maxDurationMs,
  nextDelayMs,
  timeoutMessage,
  timeoutContent,
}: {
  active: boolean;
  intervalMs: number;
  maxDurationMs: number;
  nextDelayMs?: (elapsedMs: number) => number | null;
  timeoutMessage: string;
  timeoutContent?: ReactNode;
}) {
  const router = useRouter();
  const [isPending, startRefresh] = useTransition();
  const [timedOut, setTimedOut] = useState(false);
  const controllerRef = useRef<RefreshController | null>(null);

  useEffect(() => {
    if (!active) return;

    const controller = createRefreshController({
      intervalMs,
      maxDurationMs,
      nextDelayMs,
      refresh: () => startRefresh(() => router.refresh()),
      onTimeout: () => setTimedOut(true),
    });
    controllerRef.current = controller;

    const onVisibilityChange = () => controller.setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    controller.setVisible(!document.hidden);
    controller.start();

    return () => {
      controller.stop();
      controllerRef.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, intervalMs, maxDurationMs, nextDelayMs, router]);

  useEffect(() => {
    if (!isPending) controllerRef.current?.markRefreshComplete();
  }, [isPending]);

  if (!active || !timedOut) return null;

  return (
    <Alert variant="warning">
      <p>{timeoutMessage}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          loading={isPending}
          onClick={() => {
            setTimedOut(false);
            controllerRef.current?.checkNow();
          }}
        >
          Check status
        </Button>
        {timeoutContent}
      </div>
    </Alert>
  );
}
