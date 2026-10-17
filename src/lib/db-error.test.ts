import { inspect } from "node:util";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { DatabaseError, guardRepository, safeErrorCode, sanitizeDbError } from "./db-error";

// A synthetic marker stands in for personal data. It must never survive sanitization.
const MARKER = "LEAK-MARKER-7f3a91";

/** What postgres.js throws: a PostgresError whose `detail` and `query` carry the row and SQL. */
function postgresError(code: string, constraint?: string) {
  const error = new Error(`new row violates check constraint (${MARKER})`);
  error.name = "PostgresError";
  Object.assign(error, {
    code,
    constraint_name: constraint,
    detail: `Failing row contains (${MARKER}).`,
    query: `insert into "job_posting" values ('${MARKER}')`,
    parameters: [MARKER],
  });
  return error;
}

function drizzleError(code = "23514", constraint = "job_posting_title_length") {
  return new DrizzleQueryError(
    `insert into "job_posting" ("description") values ($1)`,
    [MARKER],
    postgresError(code, constraint),
  );
}

/** Everything a logger, a serializer or a debugger could print about an error. */
function everythingPrintable(error: unknown): string {
  const own = error instanceof Error ? Object.getOwnPropertyNames(error) : [];
  return [
    String(error),
    error instanceof Error ? error.message : "",
    error instanceof Error ? error.stack : "",
    JSON.stringify(error, own),
    inspect(error, { depth: null, showHidden: true }),
  ].join("\n");
}

describe("sanitizeDbError", () => {
  it("control: the raw Drizzle error does contain the marker", () => {
    // Proves the test material is realistic: without sanitization the marker is printable.
    const text = everythingPrintable(drizzleError());
    expect(text).toContain(MARKER);
  });

  it("replaces a Drizzle query error with a DatabaseError that carries nothing but code and constraint", () => {
    const sanitized = sanitizeDbError(drizzleError());
    expect(sanitized).toBeInstanceOf(DatabaseError);
    const error = sanitized as DatabaseError;
    expect(error.code).toBe("23514");
    expect(error.constraint).toBe("job_posting_title_length");
    expect(error.message).toBe("Database operation failed (23514, job_posting_title_length).");
    expect(error.cause).toBeUndefined();
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });

  it("keeps the code that callers classify on (unique and foreign key violations)", () => {
    expect(sanitizeDbError(drizzleError("23505", "job_analysis_one_active_per_job"))).toMatchObject(
      {
        code: "23505",
        constraint: "job_analysis_one_active_per_job",
      },
    );
    expect(sanitizeDbError(drizzleError("23503"))).toMatchObject({ code: "23503" });
  });

  it("sanitizes a bare driver error and one wrapped deeper in a cause chain", () => {
    expect(sanitizeDbError(postgresError("23514"))).toBeInstanceOf(DatabaseError);
    const wrapped = new Error("outer", { cause: new Error("middle", { cause: drizzleError() }) });
    const sanitized = sanitizeDbError(wrapped);
    expect(sanitized).toBeInstanceOf(DatabaseError);
    expect(everythingPrintable(sanitized)).not.toContain(MARKER);
  });

  it("drops a code or constraint that does not match the allowlist instead of copying it", () => {
    const hostile = postgresError(`bad ${MARKER}`, `bad ${MARKER}`);
    const sanitized = sanitizeDbError(new DrizzleQueryError("select 1", [MARKER], hostile));
    expect(sanitized).toBeInstanceOf(DatabaseError);
    expect(sanitized).toMatchObject({ code: undefined, constraint: undefined });
    expect(everythingPrintable(sanitized)).not.toContain(MARKER);
  });

  it("keeps a connection failure's driver code and still drops the parameters", () => {
    const refused = Object.assign(new Error(`connect ECONNREFUSED ${MARKER}`), {
      code: "ECONNREFUSED",
    });
    const sanitized = sanitizeDbError(new DrizzleQueryError("select 1", [MARKER], refused));
    expect(sanitized).toMatchObject({ code: "ECONNREFUSED" });
    expect(everythingPrintable(sanitized)).not.toContain(MARKER);
  });

  it("leaves other errors untouched, including ones that merely have a code", () => {
    const plain = new Error("something else");
    expect(sanitizeDbError(plain)).toBe(plain);
    const withCode = Object.assign(new Error("not a database error"), { code: "23505" });
    expect(sanitizeDbError(withCode)).toBe(withCode);
    expect(sanitizeDbError("a string")).toBe("a string");
    expect(sanitizeDbError(undefined)).toBeUndefined();
  });

  it("does not loop on a circular cause chain", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    Object.assign(a, { cause: b });
    expect(sanitizeDbError(a)).toBe(a);
  });
});

describe("safeErrorCode", () => {
  it("labels database failures by code and other errors by class name only", () => {
    expect(safeErrorCode(drizzleError("23505"))).toBe("db_23505");
    expect(safeErrorCode(new DrizzleQueryError("select 1", [], new Error("no code")))).toBe(
      "db_unknown",
    );
    expect(safeErrorCode(new TypeError(`contains ${MARKER}`))).toBe("unexpected_TypeError");
    expect(safeErrorCode("a string")).toBe("unexpected");
    expect(safeErrorCode(drizzleError())).not.toContain(MARKER);
  });
});

describe("guardRepository", () => {
  const repository = {
    label: "kept",
    calls: 0,
    async create(value: string) {
      this.calls += 1;
      if (value === "db") throw drizzleError();
      if (value === "other") throw new RangeError("not a database error");
      return `created ${value}`;
    },
  };

  it("passes results, arguments and `this` through", async () => {
    const guarded = guardRepository(repository);
    await expect(guarded.create("ok")).resolves.toBe("created ok");
    expect(repository.calls).toBe(1);
    expect(guarded.label).toBe("kept");
  });

  it("rejects with a sanitized error for a database failure", async () => {
    const guarded = guardRepository(repository);
    const error = await guarded.create("db").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseError);
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });

  it("leaves other rejections as they were", async () => {
    const guarded = guardRepository(repository);
    await expect(guarded.create("other")).rejects.toBeInstanceOf(RangeError);
  });
});
