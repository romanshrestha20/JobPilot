"use client";

import type { ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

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
export function OnboardingTurnPoller() {
  const router = useRouter();

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) startTransition(() => router.refresh());
    }, 3500);
    return () => clearInterval(timer);
  }, [router]);

  return null;
}
