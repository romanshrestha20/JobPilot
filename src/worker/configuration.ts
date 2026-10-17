import { envSchema } from "@/lib/env-schema";

/**
 * Problems with the environment, as `SETTING: fixed message` lines. Never includes a value: a
 * connection string or secret could be among them.
 */
export function configurationProblems(source: Record<string, string | undefined>): string[] {
  const result = envSchema.safeParse(source);
  if (result.success) return [];
  return result.error.issues.map(
    (issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`,
  );
}
