"use client";

import type { SocialProviderId } from "@/lib/auth-config";
import { SocialSignInButton } from "./social-sign-in-button";

/** "or" and one button per configured provider; nothing when none is configured. */
export function SocialSignInSection({
  providers,
  callbackURL,
  errorCallbackURL,
  onError,
}: {
  providers: SocialProviderId[];
  callbackURL: string;
  errorCallbackURL: string;
  onError: (message: string) => void;
}) {
  if (providers.length === 0) return null;
  return (
    <>
      <div className="flex items-center gap-3 text-body-sm text-muted-foreground" role="separator">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      {providers.map((provider) => (
        <SocialSignInButton
          key={provider}
          provider={provider}
          callbackURL={callbackURL}
          errorCallbackURL={errorCallbackURL}
          onError={onError}
        />
      ))}
    </>
  );
}
