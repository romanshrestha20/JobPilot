import { isAPIError } from "better-auth/api";
import { safeErrorCode } from "@/lib/db-error";
import { type Logger, log as defaultLogger } from "@/lib/log";

/**
 * Better Auth's default handler prints the whole error object. For a database failure that is
 * the SQL with its parameters (an e-mail address, a password hash, a session token), so the
 * default is replaced by this one, which logs an event and a code and nothing else.
 *
 * - A rejected request (wrong password, rate limit, bad input) is an expected `APIError`; only
 *   its status label is logged, for example `UNAUTHORIZED` or `TOO_MANY_REQUESTS`.
 * - Anything else, including a database error, is logged by `safeErrorCode`.
 */
export function reportAuthError(error: unknown, logger: Logger = defaultLogger): void {
  if (isAPIError(error)) {
    const status = typeof error.status === "string" ? error.status : "";
    const code = /^[A-Z_]{3,40}$/.test(status) ? status : "UNKNOWN";
    if (status === "INTERNAL_SERVER_ERROR") {
      logger.error({ event: "auth.api_error", code });
    } else {
      logger.warn({ event: "auth.api_rejected", code });
    }
    return;
  }
  logger.error({ event: "auth.api_error", code: safeErrorCode(error) });
}

/**
 * Better Auth's internal logger (`Failed to create user <error>`) prints the error it was given,
 * and a database error carries the SQL parameters and the failing row. This sink replaces it:
 * the message and every argument are dropped, and only the level and a code for the first error
 * argument are written.
 */
export function reportAuthLog(
  level: "debug" | "info" | "success" | "warn" | "error",
  _message: string,
  args: unknown[],
  logger: Logger = defaultLogger,
): void {
  const error = args.find((arg) => arg instanceof Error);
  const code = error === undefined ? "log" : safeErrorCode(error);
  if (level === "error") logger.error({ event: "auth.log", code });
  else if (level === "warn") logger.warn({ event: "auth.log", code });
}
