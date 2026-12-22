import { defineConfig, devices } from "@playwright/test";
import { assertSafeTestDatabaseUrl } from "./src/test/database-guard";

try {
  process.loadEnvFile();
} catch {}

// The app under test is started on its own port, against the dedicated test database only.
// The guard refuses anything that is not a local `*_test` database different from DATABASE_URL.
const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;
const testDatabaseUrl = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
  process.env.DATABASE_URL,
]);

const FAKE_OLLAMA_PORT = 11499;
const FAKE_OLLAMA_URL = `http://127.0.0.1:${FAKE_OLLAMA_PORT}`;
const FAKE_S3_PORT = 11498;

// CV storage for both the web server and the worker: the loopback S3 stand-in (e2e/fake-s3.ts).
const S3_ENV = {
  STORAGE_PROVIDER: "s3",
  S3_ENDPOINT: `http://127.0.0.1:${FAKE_S3_PORT}`,
  S3_REGION: "us-east-1",
  S3_BUCKET: "jobpilot-e2e",
  S3_ACCESS_KEY_ID: "e2e-access-key",
  S3_SECRET_ACCESS_KEY: "e2e-secret-key",
};

export default defineConfig({
  testDir: "./e2e",
  // Emptied at the start of every run. Evaluation reports live in `eval-results/` for that reason.
  outputDir: "test-results",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  // Every test uses its own user and client address; parallel runs do not share state.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Optional (`E2E_ALL_BROWSERS=1`, after `playwright install firefox webkit`): the theme and
    // contrast checks in other engines. Not part of the default run or CI.
    ...(process.env.E2E_ALL_BROWSERS
      ? [
          {
            name: "firefox",
            testMatch: /design-system\.spec\.ts/,
            use: { ...devices["Desktop Firefox"] },
          },
          {
            name: "webkit",
            testMatch: /design-system\.spec\.ts/,
            use: { ...devices["Desktop Safari"] },
          },
        ]
      : []),
  ],
  webServer: [
    {
      // Production build in a separate directory (see next.config.ts) so it never clobbers `next dev`.
      // Turbopack cannot spawn its CSS worker in the constrained local runtime. The previously
      // verified Webpack build is deterministic and keeps E2E focused on application behavior.
      command: `pnpm exec next build --webpack && pnpm exec next start -p ${PORT}`,
      url: `${BASE_URL}/sign-in`,
      // Never reuse a server already on this port: it could be pointed at a different database.
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        NODE_ENV: "test",
        NEXT_DIST_DIR: ".next-e2e",
        NEXT_TELEMETRY_DISABLED: "1",
        DATABASE_URL: testDatabaseUrl,
        BETTER_AUTH_URL: BASE_URL,
        BETTER_AUTH_SECRET:
          process.env.BETTER_AUTH_SECRET || "e2e-only-secret-not-used-outside-tests-0123456789",
        // Provider credentials from the developer environment must never leak into E2E behavior.
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        LINKEDIN_CLIENT_ID: "",
        LINKEDIN_CLIENT_SECRET: "",
        // Both web and worker persist the same deterministic provider snapshot. No live model is
        // contacted by E2E.
        LLM_PROVIDER: "demo",
        LLM_MODEL: "e2e-placeholder",
        // Job drafts only run against a local Ollama; the web side checks the address only.
        OLLAMA_URL: FAKE_OLLAMA_URL,
        // Explicit test-only compatibility path; production rejects this setting.
        LOCAL_CANDIDATE_AI_ENABLED: "true",
        CANDIDATE_AI_SYNTHETIC_MODE: "true",
        CV_TAILORING_PROVIDER: "ollama",
        COVER_LETTER_PROVIDER: "ollama",
        CV_EXTRACTION_PROVIDER: "ollama",
        ONBOARDING_PROVIDER: "ollama",
        // Each test sends its own client address in X-Forwarded-For (e2e/fixtures.ts), playing
        // the part of a reverse proxy. The header is believed only because a proxy is declared;
        // this address is never one the tests use as a client.
        AUTH_TRUSTED_PROXIES: "10.255.255.254",
        ...S3_ENV,
        // The import form is shown; no e2e test makes a request to Greenhouse or Lever.
        JOB_IMPORT_SOURCES: "greenhouse,lever",
      },
    },
    {
      // A stand-in for a local Ollama, on loopback (e2e/fake-ollama.ts). Job drafts never use the
      // demo provider, so the worker below talks to this. It is not a model.
      command: "pnpm exec tsx e2e/fake-ollama.ts",
      wait: { stdout: /fake-ollama listening/ },
      reuseExistingServer: false,
      timeout: 30_000,
      env: { FAKE_OLLAMA_PORT: String(FAKE_OLLAMA_PORT) },
    },
    {
      command: "pnpm exec tsx e2e/fake-s3.ts",
      wait: { stdout: /fake-s3 listening/ },
      reuseExistingServer: false,
      timeout: 30_000,
      env: { FAKE_S3_PORT: String(FAKE_S3_PORT) },
    },
    {
      // The background worker, against the same guarded test database. It is not a production
      // build, so it may use the keyword-based demo provider instead of a model. It installs
      // pg-boss's own `pgboss` schema in the test database only.
      command: "pnpm worker",
      wait: { stdout: /worker\.started/ },
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        DATABASE_URL: testDatabaseUrl,
        BETTER_AUTH_URL: BASE_URL,
        BETTER_AUTH_SECRET:
          process.env.BETTER_AUTH_SECRET || "e2e-only-secret-not-used-outside-tests-0123456789",
        // Requirements extraction uses the keyword-based demo provider.
        LLM_PROVIDER: "demo",
        // Drafts ignore LLM_PROVIDER: they use this Ollama endpoint (the stand-in above) and a
        // model name, and refuse anything that is not local.
        OLLAMA_URL: FAKE_OLLAMA_URL,
        LLM_MODEL: "e2e-fake-model",
        LOCAL_CANDIDATE_AI_ENABLED: "true",
        CANDIDATE_AI_SYNTHETIC_MODE: "true",
        CV_TAILORING_PROVIDER: "ollama",
        COVER_LETTER_PROVIDER: "ollama",
        CV_EXTRACTION_PROVIDER: "ollama",
        ONBOARDING_PROVIDER: "ollama",
        // The demo provider needs an explicit development or test environment.
        NODE_ENV: "test",
        ...S3_ENV,
        // No ClamAV in e2e; allowed only outside production. Scanning is covered by
        // src/lib/malware-scan.test.ts and the processor tests.
        CV_SCANNER: "none",
      },
    },
  ],
});
