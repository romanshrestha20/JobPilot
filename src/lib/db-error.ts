import { DrizzleQueryError } from "drizzle-orm/errors";

/**
 * The boundary between database failures and the rest of the application.
 *
 * Drizzle builds its error message from the SQL text and every bound parameter
 * (`Failed query: ... params: ...`), and the driver error underneath carries the failing row
 * (`detail`). For this application those are job descriptions, profile text, skill evidence,
 * session tokens and password hashes. Anything that prints or stores an error (Next.js, the
 * pg-boss job record, Better Auth's logger) would copy them, so a database failure is replaced
 * here by an error that carries only an allowlisted SQLSTATE code and constraint name.
 *
 * What is kept: the code, so callers can still tell a unique violation (`23505`) or a foreign
 * key violation (`23503`) from a failed connection, and the constraint name, which is a schema
 * identifier. What is dropped: the message, the SQL, the parameters, the `detail` and the whole
 * `cause` chain. Errors that are not database failures pass through unchanged.
 */

/** SQLSTATE (`23505`) or a Node/driver code (`ECONNREFUSED`, `CONNECT_TIMEOUT`). */
const CODE = /^[0-9A-Z_]{3,40}$/;
/** A PostgreSQL identifier such as `job_posting_title_length`. */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const MAX_CAUSE_DEPTH = 8;

export class DatabaseError extends Error {
  /** SQLSTATE or driver code; undefined when the driver reported none or an unexpected shape. */
  readonly code: string | undefined;
  /** Name of the violated constraint, when the database reported one. */
  readonly constraint: string | undefined;

  constructor(code?: string, constraint?: string) {
    const detail = [code, constraint].filter(Boolean).join(", ");
    super(`Database operation failed${detail ? ` (${detail})` : ""}.`);
    this.name = "DatabaseError";
    this.code = code;
    this.constraint = constraint;
  }
}

function causeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "cause" in error
    ? (error as { cause?: unknown }).cause
    : undefined;
}

function isDatabaseFailure(error: unknown): boolean {
  return (
    error instanceof DrizzleQueryError || (error instanceof Error && error.name === "PostgresError")
  );
}

/** Reads one string field of an unknown object, and only if it matches the allowlist pattern. */
function allowlisted(source: unknown, keys: string[], pattern: RegExp): string | undefined {
  if (typeof source !== "object" || source === null) return undefined;
  for (const key of keys) {
    const value = (source as Record<string, unknown>)[key];
    if (typeof value === "string" && pattern.test(value)) return value;
  }
  return undefined;
}

/**
 * Replaces a database failure (at the top of the error or anywhere in its `cause` chain) with a
 * `DatabaseError`. Any other error is returned as it is.
 */
export function sanitizeDbError(error: unknown): unknown {
  if (error instanceof DatabaseError) return error;

  let found = false;
  let code: string | undefined;
  let constraint: string | undefined;
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current != null; depth += 1) {
    if (isDatabaseFailure(current)) found = true;
    code ??= allowlisted(current, ["code"], CODE);
    constraint ??= allowlisted(current, ["constraint_name", "constraint"], IDENTIFIER);
    current = causeOf(current);
  }
  // A code on an unrelated error is not evidence of a database failure.
  return found ? new DatabaseError(code, constraint) : error;
}

/**
 * A short, log-safe label for any error: `db_23505`, `db_unknown`, `unexpected_TypeError`. Never
 * contains the message or any property of the error beyond the allowlisted code and class name.
 */
export function safeErrorCode(error: unknown): string {
  const sanitized = sanitizeDbError(error);
  if (sanitized instanceof DatabaseError) return `db_${sanitized.code ?? "unknown"}`;
  const name = allowlisted(sanitized, ["name"], /^[A-Za-z]{1,40}$/);
  return name ? `unexpected_${name}` : "unexpected";
}

/**
 * Returns a copy of a repository whose methods reject with sanitized errors. Use it where a
 * repository is created, so every caller (a Server Action, the worker, a test) gets the same
 * protection and none has to remember it. Methods keep their `this`, arguments and results.
 */
export function guardRepository<T extends object>(repository: T): T {
  const guarded: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(repository)) {
    if (typeof value !== "function") {
      guarded[name] = value;
      continue;
    }
    const method = value as (...args: unknown[]) => unknown;
    guarded[name] = async (...args: unknown[]) => {
      try {
        return await method.apply(repository, args);
      } catch (error) {
        throw sanitizeDbError(error);
      }
    };
  }
  return guarded as T;
}

/**
 * Like `guardRepository`, for a library that takes a factory which builds its data-access object
 * (Better Auth's `database` option). The object the factory returns is guarded.
 */
export function guardFactory<Args extends unknown[], T extends object>(
  factory: (...args: Args) => T,
): (...args: Args) => T {
  return (...args) => guardRepository(factory(...args));
}
