import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { configurationProblems } from "./configuration";

const SECRET_MARKER = "PREFLIGHT-SECRET-MARKER-5c2e";
const base = {
  DATABASE_URL: `postgresql://user:${SECRET_MARKER}@127.0.0.1:1/none`,
  BETTER_AUTH_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: `${SECRET_MARKER}${"x".repeat(32)}`,
  LLM_PROVIDER: "demo",
};

describe("worker configuration problems", () => {
  it("reports nothing for the demo provider in development and test", () => {
    for (const NODE_ENV of ["development", "test"]) {
      expect(configurationProblems({ ...base, NODE_ENV })).toEqual([]);
    }
  });

  it("reports the demo provider for production, an unset NODE_ENV and other values", () => {
    for (const NODE_ENV of ["production", undefined, "", "staging"]) {
      expect(configurationProblems({ ...base, NODE_ENV })).not.toEqual([]);
    }
  });

  it("reports names and fixed messages only, never a value", () => {
    const text = configurationProblems({
      ...base,
      DATABASE_URL: `not a url ${SECRET_MARKER}`,
      NODE_ENV: undefined,
    }).join("\n");
    expect(text).toContain("LLM_PROVIDER");
    expect(text).not.toContain(SECRET_MARKER);
  });
});

// Starts the real worker entry point. Every refused case must exit before it reaches the
// database (the URL below points at a closed port) or logs `worker.started`.
describe("worker process startup", () => {
  const start = (extra: Record<string, string>) => {
    // Without the caller's NODE_ENV (vitest sets "test"): each case states its own.
    const env: Record<string, string | undefined> = { ...process.env, ...base, ...extra };
    if (!("NODE_ENV" in extra)) delete env.NODE_ENV;
    return spawnSync("pnpm", ["worker"], {
      env: env as NodeJS.ProcessEnv,
      encoding: "utf8",
      timeout: 30_000,
    });
  };

  it.each([
    ["production", { NODE_ENV: "production" }],
    ["unset", {}],
    ["staging", { NODE_ENV: "staging" }],
  ])("refuses the demo provider when NODE_ENV is %s", (_label, extra) => {
    const result = start(extra);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain("worker.invalid_configuration");
    expect(output).not.toContain("worker.started");
    // Stopped by the configuration check: it never tried the database.
    expect(output).not.toContain("start_failed");
    expect(output).not.toContain(SECRET_MARKER);
  });

  it("gets past the configuration check in development (and only then fails on the database)", () => {
    const result = start({ NODE_ENV: "development" });
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).not.toContain("worker.invalid_configuration");
    expect(output).not.toContain(SECRET_MARKER);
  });
});
