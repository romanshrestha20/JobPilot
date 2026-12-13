"use client";

import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { signIn } from "@/components/auth/auth-client";
import { oauthErrorMessage } from "@/components/auth/oauth-errors";
import { SocialSignInSection } from "@/components/auth/social-sign-in-section";
import { AuthShell } from "@/components/auth/auth-shell";
import type { SocialProviderId } from "@/lib/auth-config";
import { safeNextPath, withNext } from "@/lib/safe-redirect";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { linkClass } from "@/components/ui/link";

export function SignInContent({ providers }: { providers: SocialProviderId[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  // A failed OAuth sign-in comes back with `?error=<code>`; only known codes have a message.
  const oauthError = oauthErrorMessage(searchParams.get("error"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(oauthError ?? "");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const { error } = await signIn.email({ email, password });

    if (error) {
      setError(error.message ?? "Sign in failed");
      setLoading(false);
      return;
    }

    router.push(safeNextPath(next));
  }

  return (
    <AuthShell
      title="Sign in to JobPilot"
      footer={
        <>
          Don&apos;t have an account?{" "}
          <Link href={withNext("/sign-up", next)} className={linkClass}>
            Sign up
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormField id="email" label="Email">
          {(control) => (
            <Input
              {...control}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          )}
        </FormField>

        <FormField id="password" label="Password">
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          )}
        </FormField>

        {error ? <Alert variant="destructive">{error}</Alert> : null}

        <Button type="submit" loading={loading}>
          {loading ? "Signing in…" : "Sign in"}
        </Button>

        <SocialSignInSection
          providers={providers}
          callbackURL={next}
          errorCallbackURL="/sign-in"
          onError={setError}
        />
      </form>
    </AuthShell>
  );
}
