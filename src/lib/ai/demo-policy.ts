/**
 * The demo provider produces keyword matches, not model output. It is allowed only when the
 * environment says, explicitly, that this is development or a test run. An unset or unknown
 * `NODE_ENV` is not treated as development: a process started without it (the worker is, since
 * `tsx` does not set it) must not quietly run demo analysis.
 */
const DEMO_ALLOWED_ENVIRONMENTS: readonly string[] = ["development", "test"];

export const DEMO_PROVIDER_REFUSAL =
  "LLM_PROVIDER=demo is only allowed when NODE_ENV is explicitly set to development or test.";

export function isDemoProviderAllowed(nodeEnv: string | undefined): boolean {
  return nodeEnv !== undefined && DEMO_ALLOWED_ENVIRONMENTS.includes(nodeEnv);
}
