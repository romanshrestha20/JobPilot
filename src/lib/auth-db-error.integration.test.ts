import { createHmac } from "node:crypto";
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const BASE_URL = "http://localhost:3999";
const MARKER = "AUTH-LEAK-MARKER-b81d42";
const SESSION_MARKER = "SESSION-TOKEN-MARKER-9e07c5";
const SECRET = "integration-test-secret-0123456789abcdef";
// Better Auth stores `salt:key` (16 bytes and 64 bytes, hex) as the password hash.
const PASSWORD_HASH = /[0-9a-f]{32}:[0-9a-f]{128}/;
const EMAIL_PREFIX = "auth-db-error-";

// Real Better Auth, real database (the guarded `*_test` one); only configuration is stubbed.
const database = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    BETTER_AUTH_SECRET: "integration-test-secret-0123456789abcdef",
    BETTER_AUTH_URL: "http://localhost:3999",
    BETTER_AUTH_TRUSTED_ORIGINS: undefined,
  },
}));
vi.mock("@/lib/db", async () => {
  const { connectTestDatabase } = await import("@/test/integration-db");
  const connection = await connectTestDatabase();
  database.close = connection.close;
  return { db: connection.db };
});

const { auth } = await import("@/lib/auth");
const { db } = await import("@/lib/db");
const { eq, like, sql } = await import("drizzle-orm");
const { user } = await import("@/lib/schema");
const { authAdvanced, authRateLimit } = await import("@/lib/auth-config");
const { getSessionUser } = await import("@/lib/authz");
const { betterAuth } = await import("better-auth");
const { drizzleAdapter } = await import("@better-auth/drizzle-adapter");
const schema = await import("@/lib/schema");

const printed: string[] = [];
const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"] as const;

/** Captures everything written through `console`, which is where Better Auth and Next.js print. */
function captureConsole() {
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(
        args
          .map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null })))
          .join(" "),
      );
    });
  }
}

/** Better Auth with its default error handling and logging, as it behaves without our options. */
function unguardedAuth() {
  return betterAuth({
    secret: SECRET,
    baseURL: BASE_URL,
    trustedOrigins: [BASE_URL],
    rateLimit: { ...authRateLimit, enabled: false },
    advanced: authAdvanced,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true },
  });
}

function signUp(
  handler: (request: Request) => Promise<Response>,
  fields: { email: string; name: string },
) {
  return handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ ...fields, password: "a-long-enough-password" }),
    }),
  );
}

/** A session cookie with a valid signature around a token PostgreSQL cannot store (a NUL byte). */
function forgedSessionCookie(token: string) {
  const signature = createHmac("sha256", SECRET).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

beforeAll(async () => {
  // Test-only trigger: the account row of a sign-up whose e-mail starts with the hash prefix is
  // rejected by PostgreSQL after the user row was written, so the failing statement binds the
  // password hash. It is dropped in `afterAll`; no other row in the test database is affected.
  await db.execute(sql`drop trigger if exists auth_db_error_test_trigger on "account"`);
  // The application's auth instance counts requests in the database (rate_limit); start from zero
  // so a previous run within the last minute cannot throttle this one.
  await db.execute(sql`delete from rate_limit where key like '127.0.0.1|%'`);
  await db.execute(sql`
    create or replace function auth_db_error_test_fail() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from "user" u where u.id = new.user_id and u.email like 'auth-db-error-hash-%') then
        raise exception 'synthetic account failure';
      end if;
      return new;
    end $$`);
  await db.execute(sql`
    create trigger auth_db_error_test_trigger before insert on "account"
    for each row execute function auth_db_error_test_fail()`);
});

afterEach(() => {
  vi.restoreAllMocks();
  printed.length = 0;
});

afterAll(async () => {
  try {
    await db.execute(sql`drop trigger if exists auth_db_error_test_trigger on "account"`);
    await db.execute(sql`drop function if exists auth_db_error_test_fail()`);
    await db.execute(sql`delete from rate_limit where key like '127.0.0.1|%'`);
  } finally {
    await db.delete(user).where(like(user.email, `${EMAIL_PREFIX}%@example.invalid`));
    await database.close();
  }
});

describe("sign-up whose user insert fails in PostgreSQL", () => {
  // A NUL byte in the name makes the INSERT fail with the submitted values among its parameters.
  const fields = (label: string) => ({
    email: `${EMAIL_PREFIX}${label}@example.invalid`,
    name: `${MARKER}\u0000`,
  });

  it("control: Better Auth's default logging prints the submitted name", async () => {
    captureConsole();
    const response = await signUp(unguardedAuth().handler, fields("name-control"));
    expect(response.status).toBeGreaterThanOrEqual(400);
    // If this ever stops printing the marker, Better Auth changed and the guard below is moot.
    expect(printed.join("\n")).toContain(MARKER);
  });

  it("the application's auth instance prints no marker, and the response carries none", async () => {
    captureConsole();
    const response = await signUp(auth.handler, fields("name-guarded"));
    const body = await response.text();

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(body).not.toContain(MARKER);
    expect(printed.join("\n")).not.toContain(MARKER);
    // The event is still visible to an operator, by code only.
    expect(printed.join("\n")).toContain('"event":"auth.log","code":"db_22021"');
    expect(
      await db
        .select()
        .from(user)
        .where(eq(user.email, fields("name-guarded").email)),
    ).toHaveLength(0);
  });
});

describe("sign-up whose account insert fails in PostgreSQL", () => {
  // The user row was written; the account row (which holds the password hash) is rejected.
  const fields = (label: string) => ({
    email: `${EMAIL_PREFIX}hash-${label}@example.invalid`,
    name: MARKER,
  });

  it("control: Better Auth's router prints the password hash with the whole failing query", async () => {
    captureConsole();
    const response = await signUp(unguardedAuth().handler, fields("control"));
    expect(response.status).toBeGreaterThanOrEqual(400);
    const output = printed.join("\n");
    expect(output).toContain("# SERVER_ERROR:");
    expect(output).toMatch(PASSWORD_HASH);
  });

  it("the application's auth instance prints neither the hash, the name nor the e-mail", async () => {
    const input = fields("guarded");
    captureConsole();
    const response = await signUp(auth.handler, input);
    const body = await response.text();

    expect(response.status).toBeGreaterThanOrEqual(400);
    for (const text of [printed.join("\n"), body]) {
      expect(text).not.toMatch(PASSWORD_HASH);
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain(input.email);
    }
    // What remains is the event with its code, and the sanitized error Better Auth's router prints.
    expect(printed.join("\n")).toContain('"event":"auth.api_error","code":"db_P0001"');
    expect(printed.join("\n")).toContain("DatabaseError: Database operation failed (P0001).");
  });
});

describe("session lookup whose database query fails", () => {
  const headers = () =>
    new Headers({ cookie: forgedSessionCookie(`${SESSION_MARKER}\u0000`), origin: BASE_URL });

  it("control: the same lookup on an unguarded instance prints the token", async () => {
    captureConsole();
    const result = await unguardedAuth()
      .api.getSession({ headers: headers() })
      .catch((e: unknown) => e);
    const everything = [printed.join("\n"), result instanceof Error ? inspect(result) : ""];
    expect(everything.join("\n")).toContain(SESSION_MARKER);
  });

  it("getSessionUser rejects without the token, and only a code is logged", async () => {
    captureConsole();
    const error = await getSessionUser(headers()).then(
      () => new Error("expected the lookup to reject"),
      (e: unknown) => e,
    );

    // Better Auth turns the failure into its own "Failed to get session" error; that is not the
    // same as "signed out", so the caller sees a failure, not a redirect to the sign-in page.
    expect(error).toMatchObject({ message: "Failed to get session" });
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain(SESSION_MARKER);
    expect((error as Error).cause).toBeUndefined();
    expect(printed.join("\n")).not.toContain(SESSION_MARKER);
    expect(printed.join("\n")).toContain('"event":"auth.log","code":"db_22021"');
  });
});

describe("normal authentication through the guarded adapter", () => {
  const email = `${EMAIL_PREFIX}normal@example.invalid`;
  const password = "a-long-enough-password";
  const post = (path: string, body: object, cookie?: string) =>
    auth.handler(
      new Request(`${BASE_URL}/api/auth/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE_URL,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  const cookieFrom = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

  it("signs up, resolves the session, rejects a duplicate and a wrong password, signs in and out", async () => {
    captureConsole();

    const created = await post("sign-up/email", { email, name: "Normal User", password });
    expect(created.status).toBe(200);
    expect(await getSessionUser(new Headers({ cookie: cookieFrom(created) }))).toMatchObject({
      email,
    });

    // Expected rejections stay ordinary API errors with their own status and message.
    const duplicate = await post("sign-up/email", { email, name: "Again", password });
    expect(duplicate.status).toBe(422);
    expect(await duplicate.text()).toContain("USER_ALREADY_EXISTS");
    const wrong = await post("sign-in/email", { email, password: "not-the-password-at-all" });
    expect(wrong.status).toBe(401);

    const signedIn = await post("sign-in/email", { email, password });
    expect(signedIn.status).toBe(200);
    const cookie = cookieFrom(signedIn);
    expect(await getSessionUser(new Headers({ cookie }))).toMatchObject({ email });
    const signedOut = await post("sign-out", {}, cookie);
    expect(signedOut.status).toBe(200);
    expect(await getSessionUser(new Headers({ cookie }))).toBeNull();

    // Normal traffic logs no database event, and the response never carried the password.
    expect(printed.join("\n")).not.toContain("db_");
    expect(printed.join("\n")).not.toContain(password);
  });
});
