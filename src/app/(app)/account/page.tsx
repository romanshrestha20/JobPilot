import { Suspense } from "react";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSignInMethods, requireUser } from "@/features/identity/server";
import { enabledSocialProviders, isFreshSession } from "@/lib/auth-config";
import { env } from "@/lib/env";
import { ConnectedAccounts } from "./connected-accounts";

export const metadata = { title: "Account settings · JobPilot" };

export default function AccountPage() {
  return (
    <PageShell>
      <PageHeader
        title="Account settings"
        description="How you sign in to JobPilot. Nothing here is shared with a job or a model."
      />
      <Suspense fallback={<LoadingState label="Loading your account…" />}>
        <AccountContent />
      </Suspense>
    </PageShell>
  );
}

async function AccountContent() {
  const [user, { methods, sessionCreatedAt }] = await Promise.all([
    requireUser(),
    requireSignInMethods(),
  ]);
  const available = enabledSocialProviders({
    googleClientId: env.GOOGLE_CLIENT_ID,
    googleClientSecret: env.GOOGLE_CLIENT_SECRET,
    linkedinClientId: env.LINKEDIN_CLIENT_ID,
    linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET,
  });
  return (
    <Card role="region" aria-labelledby="sign-in-methods-heading">
      <CardHeader>
        <CardTitle id="sign-in-methods-heading">Sign-in methods</CardTitle>
        <CardDescription>
          Signed in as {user.email}. You can connect a provider that uses the same email address.
          Connecting never merges two JobPilot accounts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ConnectedAccounts
          methods={methods}
          available={available}
          recentSignIn={isFreshSession(sessionCreatedAt)}
        />
      </CardContent>
    </Card>
  );
}
