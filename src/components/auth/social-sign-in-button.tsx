"use client";

import { useState } from "react";
import { signIn } from "./auth-client";
import { PROVIDER_LABELS } from "./oauth-errors";
import { Button } from "@/components/ui/button";

export interface SocialSignInButtonProps {
  provider: keyof typeof PROVIDER_LABELS;
  /** Already validated with safeNextPath by the auth page. */
  callbackURL: string;
  /** Where Better Auth sends a failed sign-in, with `?error=<code>` (an auth page). */
  errorCallbackURL: string;
  onError: (message: string) => void;
}

/**
 * Starts Better Auth's redirect-based OAuth flow (ADR 0016). No provider token reaches the browser
 * code, and the server stores none.
 */
export function SocialSignInButton({
  provider,
  callbackURL,
  errorCallbackURL,
  onError,
}: SocialSignInButtonProps) {
  const [loading, setLoading] = useState(false);
  const label = PROVIDER_LABELS[provider];

  async function handleSignIn() {
    onError("");
    setLoading(true);
    try {
      const { error } = await signIn.social({ provider, callbackURL, errorCallbackURL });
      if (error) {
        onError(`${label} sign-in could not start. Please try again.`);
        setLoading(false);
      }
    } catch {
      onError(`${label} sign-in could not start. Please try again.`);
      setLoading(false);
    }
  }

  return (
    <Button type="button" variant="secondary" loading={loading} onClick={handleSignIn}>
      {loading ? `Continuing with ${label}…` : `Continue with ${label}`}
    </Button>
  );
}
