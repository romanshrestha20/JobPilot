"use client";

import type { ComponentProps } from "react";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { BoundedRefreshPoller } from "@/components/polling/bounded-refresh-poller";

type SubmitButtonProps = ComponentProps<typeof Button> & {
  pendingLabel?: string;
};

/** Shared submit control for onboarding saves and transitions. */
export function OnboardingSubmitButton({
  children,
  pendingLabel = "Saving…",
  ...props
}: SubmitButtonProps) {
  const { pending } = useFormStatus();

  return (
    <Button {...props} type="submit" loading={pending}>
      {pending ? pendingLabel : children}
    </Button>
  );
}

/** Refreshes a resumable AI session while a queued turn is still active. */
export function OnboardingTurnPoller({ timeoutContent }: { timeoutContent?: ReactNode }) {
  return (
    <BoundedRefreshPoller
      active
      intervalMs={3_500}
      maxDurationMs={10 * 60_000}
      timeoutMessage="The onboarding response is taking longer than expected. You can check again or continue manually."
      timeoutContent={timeoutContent}
    />
  );
}
