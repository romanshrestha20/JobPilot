import { Suspense } from "react";
import { env } from "@/lib/env";
import { LoadingState } from "@/components/layout/loading-state";
import { SignUpContent } from "./sign-up-content";

// useSearchParams needs a Suspense boundary under Cache Components.
export default function SignUpPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading…" />}>
      <SignUpContent googleEnabled={Boolean(env.GOOGLE_CLIENT_ID)} />
    </Suspense>
  );
}
