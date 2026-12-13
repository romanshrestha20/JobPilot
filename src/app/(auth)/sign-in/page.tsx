import { Suspense } from "react";
import { enabledSocialProviders } from "@/lib/auth-config";
import { env } from "@/lib/env";
import { LoadingState } from "@/components/layout/loading-state";
import { SignInContent } from "./sign-in-content";

// useSearchParams needs a Suspense boundary under Cache Components.
export default function SignInPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading…" />}>
      <SignInContent
        providers={enabledSocialProviders({
          googleClientId: env.GOOGLE_CLIENT_ID,
          googleClientSecret: env.GOOGLE_CLIENT_SECRET,
          linkedinClientId: env.LINKEDIN_CLIENT_ID,
          linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET,
        })}
      />
    </Suspense>
  );
}
