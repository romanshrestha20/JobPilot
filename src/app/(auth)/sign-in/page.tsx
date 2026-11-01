import { Suspense } from "react";
import { env } from "@/lib/env";
import { LoadingState } from "@/components/layout/loading-state";
import { SignInContent } from "./sign-in-content";

// useSearchParams needs a Suspense boundary under Cache Components.
export default function SignInPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading…" />}>
      <SignInContent googleEnabled={Boolean(env.GOOGLE_CLIENT_ID)} />
    </Suspense>
  );
}
