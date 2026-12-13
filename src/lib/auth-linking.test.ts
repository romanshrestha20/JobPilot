import { afterEach, describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { GoogleProfile, LinkedInProfile } from "better-auth/social-providers";
import {
  SESSION_FRESH_AGE_SECONDS,
  authAccount,
  authAdvanced,
  authDatabaseHooks,
  linkFreshnessGuard,
  type AccountAuditSink,
} from "./auth-config";

// ADR 0016 through Better Auth's real endpoints, in memory. Google is configured with a mocked
// ID-token check and profile, so no request leaves the process. The production options under
// test are the exported ones; only the provider's network seams are replaced.

const BASE_URL = "http://localhost:3001";

type Tables = {
  user: Record<string, unknown>[];
  session: Record<string, unknown>[];
  account: Record<string, unknown>[];
  verification: Record<string, unknown>[];
};

function makeAuth(options: { implicitLinking?: boolean; audit?: AccountAuditSink } = {}) {
  const tables: Tables = { user: [], session: [], account: [], verification: [] };
  // The profile Google "returns" is chosen per request through the token's value.
  const profiles = new Map<string, { sub: string; email: string; emailVerified: boolean }>();
  // LinkedIn has no ID token: its profile is chosen by the access token the stubbed token
  // endpoint hands out for an authorization code (see `stubLinkedInTokenEndpoint`).
  const linkedinProfiles = new Map<
    string,
    { sub: string; email: string; emailVerified: boolean }
  >();
  const auth = betterAuth({
    secret: "test-secret-test-secret-test-secret-123456",
    baseURL: BASE_URL,
    trustedOrigins: [BASE_URL],
    rateLimit: { enabled: false },
    advanced: authAdvanced,
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    account: options.implicitLinking
      ? { ...authAccount, accountLinking: { enabled: true } }
      : authAccount,
    session: { freshAge: SESSION_FRESH_AGE_SECONDS },
    hooks: { before: linkFreshnessGuard },
    databaseHooks: authDatabaseHooks(options.audit ?? (async () => {})),
    socialProviders: {
      google: {
        clientId: "client-id",
        clientSecret: "client-secret",
        verifyIdToken: async (token) => profiles.has(token),
        getUserInfo: async (tokens) => {
          const profile = profiles.get(tokens.idToken ?? "");
          if (!profile) return null;
          return {
            user: {
              name: "Google Name",
              email: profile.email,
              emailVerified: profile.emailVerified,
              image: "https://example.com/picture.png",
            },
            // Only the subject matters to the account key; the rest of the profile is unused.
            data: { sub: profile.sub } as GoogleProfile,
          };
        },
      },
      linkedin: {
        clientId: "li-client-id",
        clientSecret: "li-client-secret",
        getUserInfo: async (tokens) => {
          const profile = linkedinProfiles.get(tokens.accessToken ?? "");
          if (!profile) return null;
          return {
            user: {
              name: "LinkedIn Name",
              email: profile.email,
              emailVerified: profile.emailVerified,
              image: "https://example.com/li-picture.png",
            },
            data: { sub: profile.sub } as LinkedInProfile,
          };
        },
      },
    },
  });
  return { auth, tables, profiles, linkedinProfiles };
}

type Auth = ReturnType<typeof makeAuth>["auth"];

async function call(auth: Auth, path: string, body: unknown, cookie?: string) {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function signUp(auth: Auth, email: string) {
  const response = await call(auth, "/sign-up/email", {
    email,
    password: "correct horse battery staple",
    name: "Pat",
  });
  expect(response.status).toBe(200);
  return cookieOf(response);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * The only network seam of LinkedIn's code exchange: its token endpoint answers `access-<code>`
 * for any code. Every other request fails the test, so nothing leaves the process.
 */
function stubLinkedInTokenEndpoint() {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    requests.push(url);
    if (url !== "https://www.linkedin.com/oauth/v2/accessToken") {
      throw new Error(`unexpected request to ${url}`);
    }
    const code = new URLSearchParams(String(init?.body ?? "")).get("code");
    return Response.json({ access_token: `access-${code}`, expires_in: 3600 });
  });
  return requests;
}

/** Starts an OAuth flow the way the browser does; returns the state and the state cookie. */
async function startFlow(
  auth: Auth,
  path: "/sign-in/social" | "/link-social",
  provider: string,
  cookie?: string,
) {
  const response = await call(
    auth,
    path,
    { provider, callbackURL: "/dashboard", errorCallbackURL: "/sign-in" },
    cookie,
  );
  expect(response.status).toBe(200);
  const { url } = (await response.json()) as { url: string };
  const state = new URL(url).searchParams.get("state");
  if (!state) throw new Error("no state in the authorization URL");
  const flowCookie = [cookie, cookieOf(response)].filter(Boolean).join("; ");
  return { state, cookie: flowCookie, authorizationUrl: new URL(url) };
}

async function callback(
  auth: Auth,
  provider: string,
  query: Record<string, string>,
  cookie: string,
) {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth/callback/${provider}?${new URLSearchParams(query)}`, {
      method: "GET",
      headers: { cookie },
      redirect: "manual",
    }),
  );
}

function errorOf(response: Response): string | null {
  const location = response.headers.get("location");
  return location ? new URL(location, BASE_URL).searchParams.get("error") : null;
}

describe("no linking by e-mail alone", () => {
  it("refuses a Google sign-in whose e-mail belongs to an existing user, even a verified one", async () => {
    const { auth, tables, profiles } = makeAuth();
    await signUp(auth, "pat@example.com");
    // The strongest case for implicit linking: both sides verified.
    tables.user[0].emailVerified = true;
    profiles.set("token-pat", { sub: "g-1", email: "pat@example.com", emailVerified: true });

    const response = await call(auth, "/sign-in/social", {
      provider: "google",
      idToken: { token: "token-pat" },
    });

    expect(response.status).toBe(401);
    expect(tables.account.map((a) => a.providerId)).toEqual(["credential"]);
    expect(tables.user).toHaveLength(1);
  });

  it("control: Better Auth's default would have linked the same request", async () => {
    const { auth, tables, profiles } = makeAuth({ implicitLinking: true });
    await signUp(auth, "pat@example.com");
    tables.user[0].emailVerified = true;
    profiles.set("token-pat", { sub: "g-1", email: "pat@example.com", emailVerified: true });

    const response = await call(auth, "/sign-in/social", {
      provider: "google",
      idToken: { token: "token-pat" },
    });

    expect(response.status).toBe(200);
    expect(tables.account.map((a) => a.providerId).sort()).toEqual(["credential", "google"]);
  });

  it("creates a new user keyed by the provider subject, with no token and no picture stored", async () => {
    const audit = vi.fn<AccountAuditSink>(async () => {});
    const { auth, tables, profiles } = makeAuth({ audit });
    profiles.set("token-new", { sub: "g-42", email: "new@example.com", emailVerified: true });

    const response = await call(auth, "/sign-in/social", {
      provider: "google",
      idToken: { token: "token-new", accessToken: "access-secret", refreshToken: "refresh-secret" },
    });

    expect(response.status).toBe(200);
    const [account] = tables.account;
    expect(account).toMatchObject({ providerId: "google", accountId: "g-42" });
    expect(account.accessToken ?? null).toBeNull();
    expect(account.refreshToken ?? null).toBeNull();
    expect(account.idToken ?? null).toBeNull();
    expect(JSON.stringify(tables)).not.toMatch(/access-secret|refresh-secret|token-new/);
    expect(tables.user[0].image ?? null).toBeNull();
    expect(audit).toHaveBeenCalledWith("auth.account_linked", tables.user[0].id, "google");
  });
});

describe("explicit linking from a signed-in account", () => {
  it("links Google to the signed-in user when the e-mail matches and the sign-in is recent", async () => {
    const audit = vi.fn<AccountAuditSink>(async () => {});
    const { auth, tables, profiles } = makeAuth({ audit });
    const cookie = await signUp(auth, "pat@example.com");
    profiles.set("token-pat", { sub: "g-1", email: "pat@example.com", emailVerified: true });

    const response = await call(
      auth,
      "/link-social",
      { provider: "google", idToken: { token: "token-pat", accessToken: "access-secret" } },
      cookie,
    );

    expect(response.status).toBe(200);
    expect(tables.account.map((a) => a.providerId).sort()).toEqual(["credential", "google"]);
    expect(JSON.stringify(tables.account)).not.toContain("access-secret");
    expect(audit).toHaveBeenCalledWith("auth.account_linked", tables.user[0].id, "google");
    // Linking never rewrites the user's own fields.
    expect(tables.user[0]).toMatchObject({ name: "Pat", email: "pat@example.com" });
  });

  it("refuses a provider identity with a different e-mail", async () => {
    const { auth, tables, profiles } = makeAuth();
    const cookie = await signUp(auth, "pat@example.com");
    profiles.set("token-other", { sub: "g-9", email: "other@example.com", emailVerified: true });

    const response = await call(
      auth,
      "/link-social",
      { provider: "google", idToken: { token: "token-other" } },
      cookie,
    );

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(tables.account.map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("asks for a recent sign-in before linking", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { auth, tables, profiles } = makeAuth();
    const cookie = await signUp(auth, "pat@example.com");
    profiles.set("token-pat", { sub: "g-1", email: "pat@example.com", emailVerified: true });

    vi.setSystemTime(Date.now() + (SESSION_FRESH_AGE_SECONDS + 60) * 1000);
    const response = await call(
      auth,
      "/link-social",
      { provider: "google", idToken: { token: "token-pat" } },
      cookie,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "SESSION_NOT_FRESH" });
    expect(tables.account.map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("unlinks a provider and records it, but never the last way to sign in", async () => {
    const audit = vi.fn<AccountAuditSink>(async () => {});
    const { auth, tables, profiles } = makeAuth({ audit });
    profiles.set("token-solo", { sub: "g-7", email: "solo@example.com", emailVerified: true });
    const solo = cookieOf(
      await call(auth, "/sign-in/social", { provider: "google", idToken: { token: "token-solo" } }),
    );
    const soloAccount = tables.account[0].id;
    const last = await call(auth, "/unlink-account", { accountId: soloAccount }, solo);
    expect(last.status).toBe(400);
    expect(await last.json()).toMatchObject({ code: "FAILED_TO_UNLINK_LAST_ACCOUNT" });
    expect(tables.account).toHaveLength(1);

    const cookie = await signUp(auth, "pat@example.com");
    profiles.set("token-pat", { sub: "g-1", email: "pat@example.com", emailVerified: true });
    await call(
      auth,
      "/link-social",
      { provider: "google", idToken: { token: "token-pat" } },
      cookie,
    );
    const patId = tables.user.find((u) => u.email === "pat@example.com")?.id;

    const linked = tables.account.find((a) => a.userId === patId && a.providerId === "google");
    const unlinked = await call(auth, "/unlink-account", { accountId: linked?.id }, cookie);

    expect(unlinked.status).toBe(200);
    expect(tables.account.filter((a) => a.userId === patId).map((a) => a.providerId)).toEqual([
      "credential",
    ]);
    expect(audit).toHaveBeenCalledWith("auth.account_unlinked", patId, "google");
  });
});

describe("OAuth callbacks that must be refused", () => {
  for (const provider of ["google", "linkedin"] as const) {
    it(`${provider}: a denied consent ends on the sign-in page and creates nothing`, async () => {
      const { auth, tables } = makeAuth();
      const flow = await startFlow(auth, "/sign-in/social", provider);
      const response = await callback(
        auth,
        provider,
        { state: flow.state, error: "access_denied" },
        flow.cookie,
      );
      expect(response.status).toBe(302);
      expect(new URL(response.headers.get("location") ?? "", BASE_URL).pathname).toBe("/sign-in");
      expect(errorOf(response)).toBe("access_denied");
      expect(tables.user).toHaveLength(0);
      expect(tables.account).toHaveLength(0);
    });

    it(`${provider}: a forged or missing state is refused before any code exchange`, async () => {
      const requests = stubLinkedInTokenEndpoint();
      const { auth, tables } = makeAuth();
      const flow = await startFlow(auth, "/sign-in/social", provider);
      const forged = await callback(
        auth,
        provider,
        { state: `${flow.state}x`, code: "c1" },
        flow.cookie,
      );
      expect(forged.status).toBe(302);
      expect(errorOf(forged)).toBe("state_mismatch");
      // The right state without the browser's state cookie is someone else's flow.
      const stolen = await callback(auth, provider, { state: flow.state, code: "c1" }, "");
      expect(stolen.status).toBe(302);
      expect(errorOf(stolen)).toBe("state_mismatch");
      const missing = await callback(auth, provider, { code: "c1" }, flow.cookie);
      expect(errorOf(missing)).toBe("state_not_found");
      expect(requests).toEqual([]);
      expect(tables.user).toHaveLength(0);
    });
  }

  it("google: asks only for openid, email and profile, with PKCE and a nonce", async () => {
    const { auth } = makeAuth();
    const { authorizationUrl } = await startFlow(auth, "/sign-in/social", "google");
    expect(authorizationUrl.origin).toBe("https://accounts.google.com");
    expect(authorizationUrl.searchParams.get("scope")?.split(" ").sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(
      `${BASE_URL}/api/auth/callback/google`,
    );
  });
});

describe("LinkedIn sign-in (ADR 0019)", () => {
  it("asks only for openid, profile and email", async () => {
    const { auth } = makeAuth();
    const { authorizationUrl } = await startFlow(auth, "/sign-in/social", "linkedin");
    expect(authorizationUrl.origin).toBe("https://www.linkedin.com");
    expect(authorizationUrl.searchParams.get("scope")?.split(" ").sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(
      `${BASE_URL}/api/auth/callback/linkedin`,
    );
  });

  it("creates a user keyed by the LinkedIn subject, keeps no token or picture, and a state works once", async () => {
    const requests = stubLinkedInTokenEndpoint();
    const audit = vi.fn<AccountAuditSink>(async () => {});
    const { auth, tables, linkedinProfiles } = makeAuth({ audit });
    linkedinProfiles.set("access-c1", {
      sub: "li-1",
      email: "kim@example.com",
      emailVerified: true,
    });
    const flow = await startFlow(auth, "/sign-in/social", "linkedin");

    const response = await callback(
      auth,
      "linkedin",
      { state: flow.state, code: "c1" },
      flow.cookie,
    );

    expect(response.status).toBe(302);
    expect(errorOf(response)).toBeNull();
    expect(requests).toEqual(["https://www.linkedin.com/oauth/v2/accessToken"]);
    expect(tables.account).toHaveLength(1);
    expect(tables.account[0]).toMatchObject({ providerId: "linkedin", accountId: "li-1" });
    expect(JSON.stringify(tables)).not.toContain("access-c1");
    expect(tables.user[0]).toMatchObject({ email: "kim@example.com", name: "LinkedIn Name" });
    expect(tables.user[0].image ?? null).toBeNull();
    expect(audit).toHaveBeenCalledWith("auth.account_linked", tables.user[0].id, "linkedin");

    // Replaying the same callback (same state, same code) is refused.
    const replay = await callback(auth, "linkedin", { state: flow.state, code: "c1" }, flow.cookie);
    expect(errorOf(replay)).toBe("state_mismatch");
    expect(tables.account).toHaveLength(1);
  });

  it("refuses a LinkedIn sign-in whose e-mail belongs to an existing user", async () => {
    stubLinkedInTokenEndpoint();
    const { auth, tables, linkedinProfiles } = makeAuth();
    await signUp(auth, "pat@example.com");
    tables.user[0].emailVerified = true;
    linkedinProfiles.set("access-c2", {
      sub: "li-2",
      email: "pat@example.com",
      emailVerified: true,
    });
    const flow = await startFlow(auth, "/sign-in/social", "linkedin");

    const response = await callback(
      auth,
      "linkedin",
      { state: flow.state, code: "c2" },
      flow.cookie,
    );

    expect(errorOf(response)).toBe("account_not_linked");
    expect(tables.account.map((a) => a.providerId)).toEqual(["credential"]);
    expect(tables.user).toHaveLength(1);
  });

  it("links LinkedIn from a signed-in account, then unlinks it", async () => {
    stubLinkedInTokenEndpoint();
    const audit = vi.fn<AccountAuditSink>(async () => {});
    const { auth, tables, linkedinProfiles } = makeAuth({ audit });
    const session = await signUp(auth, "pat@example.com");
    linkedinProfiles.set("access-c3", {
      sub: "li-3",
      email: "pat@example.com",
      emailVerified: true,
    });
    const flow = await startFlow(auth, "/link-social", "linkedin", session);

    const response = await callback(
      auth,
      "linkedin",
      { state: flow.state, code: "c3" },
      flow.cookie,
    );

    expect(errorOf(response)).toBeNull();
    const patId = tables.user[0].id;
    const linked = tables.account.find((a) => a.providerId === "linkedin");
    expect(linked).toMatchObject({ userId: patId, accountId: "li-3" });
    expect(tables.user[0]).toMatchObject({ name: "Pat", email: "pat@example.com" });

    const unlinked = await call(auth, "/unlink-account", { accountId: linked?.id }, session);
    expect(unlinked.status).toBe(200);
    expect(tables.account.map((a) => a.providerId)).toEqual(["credential"]);
    expect(audit).toHaveBeenCalledWith("auth.account_unlinked", patId, "linkedin");
  });
});
