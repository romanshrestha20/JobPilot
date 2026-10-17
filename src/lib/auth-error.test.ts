import { APIError } from "better-auth/api";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { createLogger } from "@/lib/log";
import { reportAuthError, reportAuthLog } from "./auth-error";

const MARKER = "AUTH-UNIT-MARKER-3d9f";

function capture() {
  const lines: string[] = [];
  return { lines, logger: createLogger((level, line) => lines.push(`${level} ${line}`)) };
}

const databaseError = () =>
  new DrizzleQueryError('insert into "user" ("name") values ($1)', [MARKER], {
    ...new Error(`bad value ${MARKER}`),
    name: "PostgresError",
    code: "22021",
    detail: MARKER,
  } as unknown as Error);

describe("reportAuthError", () => {
  it("logs a database error by code only", () => {
    const { lines, logger } = capture();
    reportAuthError(databaseError(), logger);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"event":"auth.api_error"');
    expect(lines[0]).toContain('"code":"db_');
    expect(lines.join("")).not.toContain(MARKER);
  });

  it("logs a rejected request by its status label as a warning, not its message", () => {
    const { lines, logger } = capture();
    reportAuthError(
      new APIError("UNAUTHORIZED", { message: `Invalid password ${MARKER}` }),
      logger,
    );
    expect(lines[0]).toMatch(/^warn /);
    expect(lines[0]).toContain('"event":"auth.api_rejected"');
    expect(lines[0]).toContain('"code":"UNAUTHORIZED"');
    expect(lines.join("")).not.toContain(MARKER);
  });

  it("logs a server-side API error as an error", () => {
    const { lines, logger } = capture();
    reportAuthError(new APIError("INTERNAL_SERVER_ERROR", { message: MARKER }), logger);
    expect(lines[0]).toMatch(/^error /);
    expect(lines.join("")).not.toContain(MARKER);
  });

  it("logs an unknown error by class name only", () => {
    const { lines, logger } = capture();
    reportAuthError(new TypeError(MARKER), logger);
    expect(lines[0]).toContain('"code":"unexpected_TypeError"');
    expect(lines.join("")).not.toContain(MARKER);
  });
});

describe("reportAuthLog", () => {
  it("drops the message and every argument, keeping a code for the first error", () => {
    const { lines, logger } = capture();
    reportAuthLog(
      "error",
      `Failed to create user ${MARKER}`,
      [{ email: MARKER }, databaseError()],
      logger,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"event":"auth.log"');
    expect(lines[0]).toContain('"code":"db_');
    expect(lines.join("")).not.toContain(MARKER);
  });

  it("writes only warnings and errors", () => {
    const { lines, logger } = capture();
    reportAuthLog("info", "Session refreshed", [], logger);
    reportAuthLog("debug", "details", [MARKER], logger);
    reportAuthLog("warn", "Something odd", [], logger);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^warn /);
    expect(lines[0]).toContain('"code":"log"');
  });
});
