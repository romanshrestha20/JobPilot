import { auth, type User } from "@/lib/auth";
import { sanitizeDbError } from "@/lib/db-error";

export class UnauthenticatedError extends Error {
  constructor() {
    super("Authentication required");
    this.name = "UnauthenticatedError";
  }
}

// Also used for records owned by someone else, so callers cannot probe which ids exist.
export class NotFoundError extends Error {
  constructor() {
    super("Not found");
    this.name = "NotFoundError";
  }
}

/** Validates the session against the database via Better Auth; returns null when signed out. */
export async function getSessionUser(headers: Headers): Promise<User | null> {
  try {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const lifecycle = session.user as User & { deletionStatus?: string };
    return lifecycle.deletionStatus === "pending" ? null : session.user;
  } catch (error) {
    // The session lookup binds the session token as a query parameter.
    throw sanitizeDbError(error);
  }
}

export async function requireUserFromHeaders(headers: Headers): Promise<User> {
  const user = await getSessionUser(headers);
  if (!user) throw new UnauthenticatedError();
  return user;
}

/**
 * Ownership guard for an already-loaded record. Prefer scoping the query itself
 * (`WHERE id = ? AND user_id = ?`); use this when a record is loaded by id first.
 */
export function assertOwned<T extends { userId: string }>(
  record: T | null | undefined,
  user: Pick<User, "id">,
): T {
  if (!record || record.userId !== user.id) throw new NotFoundError();
  return record;
}

/** One way the user can sign in: a password, or an external identity (ADR 0016). */
export type SignInMethod = { accountId: string; providerId: string };

/**
 * The signed-in user's sign-in methods and when this session began (for the recent-sign-in rule).
 * Only Better Auth's row id and provider id are returned: never the provider subject or a token.
 */
export async function getSignInMethods(
  headers: Headers,
): Promise<{ methods: SignInMethod[]; sessionCreatedAt: Date } | null> {
  try {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const accounts = await auth.api.listUserAccounts({ headers });
    return {
      methods: accounts.map((account) => ({
        accountId: account.id,
        providerId: account.providerId,
      })),
      sessionCreatedAt: new Date(session.session.createdAt),
    };
  } catch (error) {
    throw sanitizeDbError(error);
  }
}
