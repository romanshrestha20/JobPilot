"use client";

import { useState } from "react";
import { signIn } from "./auth-client";
import { Button } from "@/components/ui/button";

export interface GoogleSignInButtonProps {
  /** Already validated with safeNextPath by the auth page. */
  callbackURL: string;
  onError: (message: string) => void;
}

/** Starts Better Auth's redirect-based Google OAuth flow. No provider token reaches the browser code. */
export function GoogleSignInButton({ callbackURL, onError }: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState(false);

  async function handleGoogleSignIn() {
    onError("");
    setLoading(true);

    try {
      const { error } = await signIn.social({ provider: "google", callbackURL });
      if (error) {
        onError(error.message ?? "Google sign-in failed");
        setLoading(false);
      }
    } catch {
      onError("Google sign-in failed");
      setLoading(false);
    }
  }

  return (
    <Button type="button" variant="secondary" loading={loading} onClick={handleGoogleSignIn}>
      {loading ? "Continuing with Google…" : "Continue with Google"}
    </Button>
  );
}
