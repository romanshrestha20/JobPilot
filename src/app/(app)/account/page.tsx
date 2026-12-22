import { Suspense } from "react";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSignInMethods, requireUser } from "@/features/identity/server";
import { enabledSocialProviders, isFreshSession } from "@/lib/auth-config";
import { env } from "@/lib/env";
import { ConnectedAccounts } from "./connected-accounts";
import { scheduleAccountDeletion } from "./actions";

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
      <CardHeader>
        <CardTitle>Delete account</CardTitle>
        <CardDescription>
          Your account is deactivated immediately. You have 14 days to contact support before your
          profile, jobs, drafts, CVs and sign-in methods are permanently purged.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={scheduleAccountDeletion} className="flex max-w-md flex-col gap-3">
          <label htmlFor="account-delete-confirmation" className="text-label text-foreground">
            Type DELETE to confirm
          </label>
          <input
            id="account-delete-confirmation"
            name="confirmation"
            required
            autoComplete="off"
            className="rounded-md border bg-background px-3 py-2"
          />
          <button type="submit" className="rounded-md bg-destructive px-4 py-2 text-white">
            Schedule account deletion
          </button>
        </form>
      </CardContent>
    </Card>
  );
}
