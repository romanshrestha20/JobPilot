"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient, signOut } from "@/components/auth/auth-client";
import { PROVIDER_LABELS, oauthErrorMessage } from "@/components/auth/oauth-errors";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { SocialProviderId } from "@/lib/auth-config";

type Method = { accountId: string; providerId: string };

/** What each provider shares, stated before the user connects it (ADR 0019 for LinkedIn). */
const SHARES: Record<SocialProviderId, string> = {
  google: "Google shares your name and email address. JobPilot asks for nothing else.",
  linkedin:
    "LinkedIn shares your name and email address. JobPilot does not import your experience, education or skills from LinkedIn.",
};

export function ConnectedAccounts({
  methods,
  available,
  recentSignIn,
}: {
  methods: Method[];
  available: SocialProviderId[];
  recentSignIn: boolean;
}) {
  const router = useRouter();
  const linkError = oauthErrorMessage(useSearchParams().get("error"));
  const [error, setError] = useState(linkError ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const hasPassword = methods.some((method) => method.providerId === "credential");
  const onlyOne = methods.length <= 1;

  async function connect(provider: SocialProviderId) {
    setError("");
    setBusy(provider);
    const { error } = await authClient.linkSocial({
      provider,
      callbackURL: "/account",
      errorCallbackURL: "/account",
    });
    if (error) {
      setError(
        error.code === "SESSION_NOT_FRESH"
          ? "For your security, sign in again before changing how you sign in."
          : `${PROVIDER_LABELS[provider]} could not be connected. Please try again.`,
      );
      setBusy(null);
    }
  }

  async function disconnect(method: Method, label: string) {
    setError("");
    setBusy(method.accountId);
    const { error } = await authClient.unlinkAccount({ accountId: method.accountId });
    setBusy(null);
    if (error) {
      setError(
        error.code === "SESSION_NOT_FRESH"
          ? "For your security, sign in again before changing how you sign in."
          : `${label} could not be disconnected. Please try again.`,
      );
      return;
    }
    router.refresh();
  }

  async function signInAgain() {
    await signOut();
    router.replace("/sign-in?next=/account");
  }

  return (
    <div className="flex flex-col gap-4">
      {!recentSignIn ? (
        <Alert variant="info">
          To connect or disconnect a provider, sign in again first (sessions older than 10 minutes
          cannot change sign-in methods).{" "}
          <Button type="button" variant="secondary" size="sm" onClick={signInAgain}>
            Sign in again
          </Button>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      ) : null}
      <ul className="flex flex-col divide-y rounded-md border" aria-label="Sign-in methods">
        <li className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-label text-foreground">Email and password</p>
            <p className="text-caption text-muted-foreground">
              {hasPassword ? "Set up." : "Not set up for this account."}
            </p>
          </div>
        </li>
        {(Object.keys(PROVIDER_LABELS) as SocialProviderId[])
          .filter(
            (provider) =>
              available.includes(provider) || methods.some((m) => m.providerId === provider),
          )
          .map((provider) => {
            const label = PROVIDER_LABELS[provider];
            const method = methods.find((m) => m.providerId === provider);
            return (
              <li key={provider} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-label text-foreground">{label}</p>
                  <p className="text-caption text-muted-foreground">
                    {method ? "Connected." : SHARES[provider]}
                  </p>
                </div>
                {method ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!recentSignIn || onlyOne}
                    loading={busy === method.accountId}
                    onClick={() => disconnect(method, label)}
                    aria-describedby={onlyOne ? "last-method-note" : undefined}
                  >
                    Disconnect {label}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!recentSignIn}
                    loading={busy === provider}
                    onClick={() => connect(provider)}
                  >
                    Connect {label}
                  </Button>
                )}
              </li>
            );
          })}
      </ul>
      {onlyOne ? (
        <p id="last-method-note" className="text-caption text-muted-foreground">
          Your only way to sign in cannot be disconnected.
        </p>
      ) : null}
    </div>
  );
}
