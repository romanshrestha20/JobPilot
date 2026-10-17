import { inspect } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const BASE_URL = "http://localhost:3999";
const SECRET = "integration-test-secret-0123456789abcdef";
const PATH = "/sign-in/email";
const MAX = 5; // AUTH_RATE_LIMIT_RULE.max
const SECRET_EMAIL = "rate-limit-secret-marker@example.invalid";
const SECRET_PASSWORD = "RATE-LIMIT-PASSWORD-MARKER-4f2a";

// The application's own auth instance (so its logger and error hooks are the ones exercised),
// against the guarded `*_test` database. Without AUTH_TRUSTED_PROXIES.
const database = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    BETTER_AUTH_SECRET: "integration-test-secret-0123456789abcdef",
    BETTER_AUTH_URL: "http://localhost:3999",
    BETTER_AUTH_TRUSTED_ORIGINS: undefined,
    AUTH_TRUSTED_PROXIES: undefined,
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
const { sql } = await import("drizzle-orm");
const { betterAuth } = await import("better-auth");
const { drizzleAdapter } = await import("@better-auth/drizzle-adapter");
const { authAdvanced, authIpAddress, authRateLimit } = await import("@/lib/auth-config");
const { guardFactory } = await import("@/lib/db-error");
const { assertSafeTestDatabaseUrl } = await import("@/test/database-guard");
const schema = await import("@/lib/schema");
const { bigint, integer, pgTable, text } = await import("drizzle-orm/pg-core");

type Handler = (request: Request) => Promise<Response>;

/** Another "application instance": its own connection pool and Better Auth, same database. */
const extraPools: Array<ReturnType<typeof postgres>> = [];
function instance(trustedProxies: string[] = []): Handler {
  const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [process.env.DATABASE_URL]);
  const client = postgres(url, { max: 10, onnotice: () => {} });
  extraPools.push(client);
  return betterAuth({
    secret: SECRET,
    baseURL: BASE_URL,
    trustedOrigins: [BASE_URL],
    rateLimit: authRateLimit,
    advanced: { ...authAdvanced, ipAddress: authIpAddress(trustedProxies) },
    database: drizzleAdapter(drizzle(client), { provider: "pg", schema }),
    emailAndPassword: { enabled: true },
  }).handler;
}

function signIn(handler: Handler, headers: Record<string, string> = {}) {
  return handler(
    new Request(`${BASE_URL}/api/auth${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify({ email: SECRET_EMAIL, password: SECRET_PASSWORD }),
    }),
  );
}

const statuses = (responses: Response[]) => responses.map((r) => r.status);
const keys = async () =>
  (await db.execute<{ key: string }>(sql`select key from rate_limit order by key`)).map(
    (row) => row.key,
  );

// The table belongs to the guarded `*_test` database, and these tests need exact counts.
async function clearTestRows() {
  await db.execute(sql`delete from rate_limit`);
}

const printed: string[] = [];
function captureConsole() {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(
        args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: null }))).join(" "),
      );
    });
  }
}

beforeAll(clearTestRows);
beforeEach(clearTestRows);
afterEach(() => {
  vi.restoreAllMocks();
  printed.length = 0;
});
afterAll(async () => {
  await clearTestRows();
  await Promise.all(extraPools.map((client) => client.end()));
  await database.close();
});

describe("threshold and generic response", () => {
  it("allows the configured number of attempts, then answers 429 with a generic body", async () => {
    captureConsole();
    const responses: Response[] = [];
    for (let i = 0; i < MAX + 2; i++) responses.push(await signIn(auth.handler));

    expect(statuses(responses)).toEqual([401, 401, 401, 401, 401, 429, 429]);
    const throttled = responses[MAX]!;
    const body = await throttled.text();
    expect(JSON.parse(body)).toEqual({ message: "Too many requests. Please try again later." });
    expect(Number(throttled.headers.get("x-retry-after"))).toBeGreaterThan(0);

    // Nothing about the request reaches the response, the store or the output.
    const stored = await db.execute(sql`select * from rate_limit`);
    for (const text of [body, inspect(stored, { depth: null }), printed.join("\n")]) {
      expect(text).not.toContain(SECRET_EMAIL);
      expect(text).not.toContain(SECRET_PASSWORD);
    }
  });

  it("stores one row per client and path, holding an id, a count and a time and nothing else", async () => {
    await signIn(auth.handler);
    const rows = await db.execute<Record<string, unknown>>(sql`select * from rate_limit`);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(["count", "id", "key", "last_request"]);
    expect(rows[0]!.key).toBe(`127.0.0.1|${PATH}`);
  });
});

describe("expiry and reset", () => {
  it("lets a client in again once its window has passed, with a fresh count", async () => {
    for (let i = 0; i < MAX; i++) await signIn(auth.handler);
    expect((await signIn(auth.handler)).status).toBe(429);

    // 61 s later (the window is 60 s): move the stored time back rather than sleeping.
    await db.execute(sql`update rate_limit set last_request = last_request - 61000`);

    expect((await signIn(auth.handler)).status).toBe(401);
    const [row] = await db.execute<{ count: number }>(sql`select count from rate_limit`);
    expect(row!.count).toBe(1);
    // ...and the limit applies again from the new window.
    for (let i = 1; i < MAX; i++) await signIn(auth.handler);
    expect((await signIn(auth.handler)).status).toBe(429);
  });

  it("does not reset inside the window", async () => {
    for (let i = 0; i < MAX; i++) await signIn(auth.handler);
    await db.execute(sql`update rate_limit set last_request = last_request - 30000`);
    expect((await signIn(auth.handler)).status).toBe(429);
  });
});

describe("concurrency", () => {
  it("lets exactly the limit through when requests arrive at the same time", async () => {
    const handler = instance();
    const responses = await Promise.all(Array.from({ length: 30 }, () => signIn(handler)));
    const allowed = responses.filter((r) => r.status !== 429).length;
    expect(allowed).toBe(MAX);
    const [row] = await db.execute<{ count: number }>(sql`select count from rate_limit`);
    expect(row!.count).toBe(MAX);
  });
});

describe("several application instances", () => {
  it("share one counter", async () => {
    const [a, b] = [instance(), instance()];
    const first = [await signIn(a), await signIn(a), await signIn(a)];
    const second = [await signIn(b), await signIn(b), await signIn(b), await signIn(a)];
    expect(statuses([...first, ...second])).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });

  it("share one counter when both are busy at once", async () => {
    const [a, b] = [instance(), instance()];
    const responses = await Promise.all(
      Array.from({ length: 40 }, (_, i) => signIn(i % 2 === 0 ? a : b)),
    );
    expect(responses.filter((r) => r.status !== 429)).toHaveLength(MAX);
  });

  it("keep the counter across a restart (a new instance sees the old count)", async () => {
    const before = instance();
    for (let i = 0; i < MAX; i++) await signIn(before);
    expect((await signIn(instance())).status).toBe(429);
  });
});

describe("client address and forwarding headers", () => {
  const spoofed = (n: number) => ({ "x-forwarded-for": `6.6.6.${n}` });

  it("ignores X-Forwarded-For when no proxy is trusted: rotating it does not escape the limit", async () => {
    const handler = instance();
    const responses: Response[] = [];
    for (let i = 1; i <= MAX + 3; i++) responses.push(await signIn(handler, spoofed(i)));
    expect(statuses(responses).slice(MAX)).toEqual([429, 429, 429]);
    // No bucket was created for any address the client claimed.
    expect((await keys()).some((key) => key.startsWith("6.6.6."))).toBe(false);
  });

  const proxies = ["10.0.0.0/8"];

  it("with a trusted proxy, buckets by the address the proxy saw, not by what the client sent first", async () => {
    const handler = instance(proxies);
    const responses: Response[] = [];
    for (let i = 1; i <= MAX + 2; i++) {
      // The client prepends a different forged address each time; the proxy appended the real one.
      responses.push(
        await signIn(handler, { "x-forwarded-for": `6.6.6.${i}, 198.51.100.50, 10.0.0.2` }),
      );
    }
    expect(statuses(responses).slice(MAX)).toEqual([429, 429]);
    expect(await keys()).toEqual([`198.51.100.50|${PATH}`]);
  });

  it("with a trusted proxy, another real client has its own allowance", async () => {
    const handler = instance(proxies);
    for (let i = 0; i < MAX + 1; i++) {
      await signIn(handler, { "x-forwarded-for": "198.51.100.60, 10.0.0.2" });
    }
    const other = await signIn(handler, { "x-forwarded-for": "198.51.100.61, 10.0.0.2" });
    expect(other.status).toBe(401);
  });

  it("ignores IPv6 formatting tricks: the same client in different spellings shares a bucket", async () => {
    const handler = instance(proxies);
    const spellings = ["2001:db8::1", "2001:0db8:0:0:0:0:0:1", "2001:DB8:0000::0001"];
    const responses: Response[] = [];
    for (let i = 0; i < MAX + 1; i++) {
      responses.push(await signIn(handler, { "x-forwarded-for": `${spellings[i % 3]}, 10.0.0.2` }));
    }
    expect(responses[MAX]!.status).toBe(429);
    expect(await keys()).toHaveLength(1);
  });
});

describe("when the counter table cannot be used", () => {
  // A missing production migration, or a role without privileges on `rate_limit`, makes the
  // counter query fail. Simulated with a model whose table does not exist.
  function instanceWithoutTable(): Handler {
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 2, onnotice: () => {} });
    extraPools.push(client);
    const missing = pgTable("rate_limit_table_that_does_not_exist", {
      id: text("id").primaryKey(),
      key: text("key").notNull().unique(),
      count: integer("count").notNull(),
      lastRequest: bigint("last_request", { mode: "number" }).notNull(),
    });
    return betterAuth({
      secret: SECRET,
      baseURL: BASE_URL,
      trustedOrigins: [BASE_URL],
      rateLimit: authRateLimit,
      advanced: { ...authAdvanced, ipAddress: authIpAddress([]) },
      // Guarded like the application's own adapter (src/lib/auth.ts).
      database: guardFactory(
        drizzleAdapter(drizzle(client), {
          provider: "pg",
          schema: { ...schema, rateLimit: missing },
        }),
      ),
      emailAndPassword: { enabled: true },
      logger: { disabled: true },
    }).handler;
  }

  it("fails every authentication request, with a sanitized error, and never skips the limit", async () => {
    const handler = instanceWithoutTable();
    for (let i = 0; i < MAX + 3; i++) {
      // The request is neither answered (401) nor throttled (429) nor let through: it throws, and
      // the application's route turns that into a 500.
      const error = await signIn(handler).then(
        (response) => new Error(`answered with ${response.status}`),
        (e: unknown) => e,
      );
      expect(error).toMatchObject({
        name: "DatabaseError",
        code: "42P01",
        message: "Database operation failed (42P01).",
      });
      const text = inspect(error, { depth: null, showHidden: true });
      for (const secret of [SECRET_EMAIL, SECRET_PASSWORD, "127.0.0.1|", "rate_limit_table"]) {
        expect(text).not.toContain(secret);
      }
    }
  });
});
