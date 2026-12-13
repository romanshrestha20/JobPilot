// Pure configuration helpers for src/lib/auth.ts, kept separate so they can be unit tested.
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { isAuditProvider, type AuditProvider } from "./audit-events";

/** Sign-in and sign-up are the credential-guessing surface: tighter than the 100 req / 10 s default. */
export const AUTH_RATE_LIMIT_RULE = { window: 60, max: 5 } as const;

export const authRateLimit = {
  // Explicit: better-auth only enables rate limiting in production by default.
  enabled: true,
  window: 10,
  max: 100,
  // PostgreSQL (`rate_limit` table): counters are shared by every instance and survive a restart.
  // Better Auth checks and increments them with one conditional UPDATE, so concurrent requests
  // cannot all pass a stale read.
  storage: "database",
  customRules: {
    "/sign-in/email": AUTH_RATE_LIMIT_RULE,
    "/sign-up/email": AUTH_RATE_LIMIT_RULE,
  },
} as const;

/**
 * How the rate limiter identifies a client.
 *
 * - With trusted proxies: `X-Forwarded-For` is read from the right, skipping those proxies, and
 *   the first other address is the client. Entries a client prepends are ignored. This holds only
 *   if clients cannot reach the application except through the proxy.
 * - Without: no forwarding header is read, so a client cannot choose its own bucket by sending
 *   one. Every client then shares one bucket per path, which cannot be spoofed but lets a single
 *   client exhaust the limit for all users (see docs/security.md). Development and test runs
 *   resolve to localhost.
 */
export function authIpAddress(trustedProxies: readonly string[]) {
  return trustedProxies.length > 0
    ? { ipAddressHeaders: ["x-forwarded-for"], trustedProxies: [...trustedProxies] }
    : { ipAddressHeaders: [] as string[] };
}

/**
 * Origin and CSRF validation must never be switched off. Better Auth skips the origin check by
 * default when it detects a test runtime, so this is stated explicitly rather than left to defaults.
 */
export const authAdvanced = {
  disableOriginCheck: false,
  disableCSRFCheck: false,
} as const;

export type SocialCredentials = {
  googleClientId?: string;
  googleClientSecret?: string;
  linkedinClientId?: string;
  linkedinClientSecret?: string;
};

/** The external identity providers JobPilot can offer (ADR 0016, 0019). */
export const SOCIAL_PROVIDERS = ["google", "linkedin"] as const;
export type SocialProviderId = (typeof SOCIAL_PROVIDERS)[number];

/**
 * The providers whose complete server-side credential pair is present. A provider without both
 * values is left out, so no OAuth route is offered that cannot authenticate. Neither requests
 * more than `openid email profile` (Better Auth's defaults for both). The provider's picture is
 * dropped by `authDatabaseHooks` before the user row is written.
 */
export function socialProviders(credentials: SocialCredentials) {
  const google =
    credentials.googleClientId && credentials.googleClientSecret
      ? {
          clientId: credentials.googleClientId,
          clientSecret: credentials.googleClientSecret,
        }
      : undefined;
  const linkedin =
    credentials.linkedinClientId && credentials.linkedinClientSecret
      ? {
          clientId: credentials.linkedinClientId,
          clientSecret: credentials.linkedinClientSecret,
        }
      : undefined;
  return { ...(google ? { google } : {}), ...(linkedin ? { linkedin } : {}) };
}

/** Which providers are configured, for the UI (names only, never credentials). */
export function enabledSocialProviders(credentials: SocialCredentials): SocialProviderId[] {
  return SOCIAL_PROVIDERS.filter((id) => id in socialProviders(credentials));
}

/**
 * A session younger than this counts as a recent sign-in. Better Auth requires it for unlinking
 * and other sensitive endpoints (`freshAge`), and `linkFreshnessGuard` requires it for linking.
 */
export const SESSION_FRESH_AGE_SECONDS = 10 * 60;

export function isFreshSession(createdAt: Date | string, now: Date = new Date()): boolean {
  return now.getTime() - new Date(createdAt).getTime() < SESSION_FRESH_AGE_SECONDS * 1000;
}

/**
 * Account linking (ADR 0016): never by matching e-mail alone. An identity is attached to an
 * existing user only when that user, signed in recently, starts the link; the provider's e-mail
 * must then match and be verified by the provider. Linking never rewrites the user's name or
 * e-mail, and the last way to sign in cannot be removed.
 */
export const authAccount = {
  // A second layer: tokens are dropped before storage (see `withoutProviderTokens`).
  encryptOAuthTokens: true,
  accountLinking: {
    enabled: true,
    disableImplicitLinking: true,
    allowDifferentEmails: false,
    updateUserInfoOnLink: false,
    allowUnlinkingAll: false,
  },
} as const;

const TOKEN_FIELDS = [
  "accessToken",
  "refreshToken",
  "idToken",
  "accessTokenExpiresAt",
  "refreshTokenExpiresAt",
] as const;

/**
 * JobPilot calls no provider API, so it keeps no provider token: every token field of an account
 * row being written is replaced with null. A credential (password) row has none to begin with.
 */
export function withoutProviderTokens<T extends Record<string, unknown>>(account: T): T {
  const copy: Record<string, unknown> = { ...account };
  for (const field of TOKEN_FIELDS) {
    if (field in copy) copy[field] = null;
  }
  return copy as T;
}

/**
 * `hooks.before`: linking an identity needs a recent sign-in, like Better Auth's own unlinking.
 * Without a session the endpoint itself answers 401.
 */
export const linkFreshnessGuard = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/link-social") return;
  const session = await getSessionFromCtx(ctx);
  if (!session) return;
  if (!isFreshSession(session.session.createdAt)) {
    throw new APIError("FORBIDDEN", {
      code: "SESSION_NOT_FRESH",
      message: "Sign in again to connect an account.",
    });
  }
});

/** Where account-lifecycle events go. Implementations must not throw into Better Auth. */
export type AccountAuditSink = (
  event: "auth.account_linked" | "auth.account_unlinked",
  userId: string,
  provider: AuditProvider,
) => Promise<void>;

/**
 * `databaseHooks`: no provider token is ever written (create and update), and attaching or
 * removing an external identity is recorded. Only the provider label and the user id are passed
 * on; never a token, e-mail or profile field.
 */
export function authDatabaseHooks(audit: AccountAuditSink) {
  const report = (event: Parameters<AccountAuditSink>[0], account: Record<string, unknown>) => {
    const { providerId, userId } = account;
    if (!isAuditProvider(providerId) || typeof userId !== "string") return Promise.resolve();
    return audit(event, userId, providerId);
  };
  // A provider's picture URL is not kept: JobPilot shows none, and storing it would only record
  // where the user's photo lives (ADR 0016, decision 7; ADR 0019).
  const withoutPicture = async (user: Record<string, unknown>) => ({
    data: "image" in user ? { ...user, image: null } : user,
  });
  return {
    user: {
      create: { before: withoutPicture },
      update: { before: withoutPicture },
    },
    account: {
      create: {
        before: async (account: Record<string, unknown>) => ({
          data: withoutProviderTokens(account),
        }),
        after: async (account: Record<string, unknown>) => report("auth.account_linked", account),
      },
      update: {
        before: async (account: Record<string, unknown>) => ({
          data: withoutProviderTokens(account),
        }),
      },
      delete: {
        after: async (account: Record<string, unknown>) => report("auth.account_unlinked", account),
      },
    },
  };
}

/** Reduces a URL to its origin (`scheme://host[:port]`), or null if it is not a plain http(s) origin. */
function toOrigin(value: string): string | null {
  if (value.includes("*")) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // Reject anything that is not just an origin (paths, credentials, wildcards would widen trust).
  if (url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  return url.origin;
}

/**
 * Origins allowed to make state-changing auth requests: the app's own base URL plus any
 * explicitly listed extras (comma-separated). Invalid entries throw so a typo cannot
 * silently widen or narrow trust.
 */
export function resolveTrustedOrigins(baseUrl: string, extra?: string): string[] {
  let base: string;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
    base = url.origin;
  } catch {
    throw new Error("BETTER_AUTH_URL must be an http(s) URL");
  }

  const origins = new Set<string>([base]);
  for (const entry of (extra ?? "").split(",")) {
    if (!entry.trim()) continue;
    const origin = toOrigin(entry);
    if (!origin) throw new Error("BETTER_AUTH_TRUSTED_ORIGINS contains an invalid origin");
    origins.add(origin);
  }
  return [...origins];
}
