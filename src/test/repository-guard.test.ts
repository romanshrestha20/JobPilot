import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DrizzleQueryError } from "drizzle-orm/errors";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { DatabaseError } from "@/lib/db-error";

// A database failure carries SQL parameters and the failing row (see src/lib/db-error.ts). This
// file keeps the guarantee from eroding: every module that talks to the database is known, every
// repository is exercised against a failing database, and nothing else may run queries.

const SRC = fileURLToPath(new URL("..", import.meta.url));
const MARKER = "GUARD-LEAK-MARKER-2b6e90";
const ID = "11111111-1111-4111-8111-111111111111";

/** Modules that take the database and run queries. Each is exercised below. */
const REPOSITORY_MODULES = [
  "features/account-deletion/repository.ts",
  "features/candidate-profile/reader.ts",
  "features/candidate-profile/repository.ts",
  "features/candidate-profile/education/repository.ts",
  "features/candidate-profile/experience/repository.ts",
  "features/candidate-profile/projects/repository.ts",
  "features/candidate-profile/skills/repository.ts",
  "features/candidate-profile/expanded-repository.ts",
  "features/candidate-profile/suggestion-application.ts",
  "features/candidate-onboarding/repository.ts",
  "features/candidate-onboarding/apply.ts",
  "features/cv-import/repository.ts",
  "features/job-analysis/repository.ts",
  "features/job-drafts/repository.ts",
  "features/job-intake/reader.ts",
  "features/job-intake/repository.ts",
  "features/job-intake/saved-search-repository.ts",
  "features/job-intake/tracking/repository.ts",
  "features/dashboard/repository.ts",
  "features/portfolio-import/repository.ts",
  "lib/ai-consent-repository.ts",
  "lib/audit.ts",
  "lib/health-repository.ts",
];

/** Static imports, so the bundler resolves them. Keep in step with REPOSITORY_MODULES. */
const LOAD: Record<string, () => Promise<Record<string, unknown>>> = {
  "features/account-deletion/repository.ts": () => import("@/features/account-deletion/repository"),
  "features/candidate-profile/reader.ts": () => import("@/features/candidate-profile/reader"),
  "features/job-drafts/repository.ts": () => import("@/features/job-drafts/repository"),
  "features/candidate-profile/repository.ts": () =>
    import("@/features/candidate-profile/repository"),
  "features/candidate-profile/education/repository.ts": () =>
    import("@/features/candidate-profile/education/repository"),
  "features/candidate-profile/experience/repository.ts": () =>
    import("@/features/candidate-profile/experience/repository"),
  "features/candidate-profile/projects/repository.ts": () =>
    import("@/features/candidate-profile/projects/repository"),
  "features/candidate-profile/skills/repository.ts": () =>
    import("@/features/candidate-profile/skills/repository"),
  "features/cv-import/repository.ts": () => import("@/features/cv-import/repository"),
  "features/job-analysis/repository.ts": () => import("@/features/job-analysis/repository"),
  "features/job-intake/reader.ts": () => import("@/features/job-intake/reader"),
  "features/job-intake/repository.ts": () => import("@/features/job-intake/repository"),
  "features/job-intake/saved-search-repository.ts": () =>
    import("@/features/job-intake/saved-search-repository"),
  "features/job-intake/tracking/repository.ts": () =>
    import("@/features/job-intake/tracking/repository"),
  "features/dashboard/repository.ts": () => import("@/features/dashboard/repository"),
  "features/portfolio-import/repository.ts": () => import("@/features/portfolio-import/repository"),
  "features/candidate-profile/expanded-repository.ts": () =>
    import("@/features/candidate-profile/expanded-repository"),
  "features/candidate-profile/suggestion-application.ts": () =>
    import("@/features/candidate-profile/suggestion-application"),
  "features/candidate-onboarding/repository.ts": () =>
    import("@/features/candidate-onboarding/repository"),
  "features/candidate-onboarding/apply.ts": () => import("@/features/candidate-onboarding/apply"),
  "lib/ai-consent-repository.ts": () => import("@/lib/ai-consent-repository"),
  "lib/audit.ts": () => import("@/lib/audit"),
  "lib/health-repository.ts": () => import("@/lib/health-repository"),
};

/** Modules that only bind the database to repositories or to a library that needs it. */
const COMPOSITION_ROOTS = [
  "features/account-deletion/index.ts",
  "features/account-deletion/processing.ts",
  "app/(app)/jobs/[id]/_analysis/server.ts",
  "app/(app)/jobs/[id]/_drafts/server.ts",
  "app/api/health/route.ts",
  "features/job-drafts/sources.ts",
  "features/candidate-profile/index.ts",
  "features/candidate-onboarding/runtime.ts",
  "features/cv-import/index.ts",
  "features/cv-import/processing.ts",
  "features/job-intake/index.ts",
  "features/job-intake/saved-search.ts",
  "features/dashboard/index.ts",
  "app/(app)/profile/import/portfolio-actions.ts",
  "features/job-matching/index.ts",
  "lib/auth.ts",
  "lib/db.ts",
  "worker/index.ts",
];

function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : productionFiles(path);
    const isSource = /\.(ts|tsx)$/.test(entry.name);
    const isTestFile = /\.(test|integration\.test)\.|testkit/.test(entry.name);
    return isSource && !isTestFile ? [path] : [];
  });
}

const TOUCHES_DATABASE =
  /from\s+["']@\/lib\/db["']|PostgresJsDatabase|drizzle-orm\/postgres-js|from\s+["']postgres["']/;
const RUNS_QUERIES = /\bdb\s*\.\s*(select|insert|update|delete|execute|transaction|query)\b/;

/** A database whose every query, however it is built, fails like a real one: with the marker. */
function failingDatabase(): PostgresJsDatabase {
  const driverError = Object.assign(new Error(`row contains ${MARKER}`), {
    name: "PostgresError",
    code: "23514",
    detail: MARKER,
  });
  const failure = () => new DrizzleQueryError(`select ... where "x" = $1`, [MARKER], driverError);
  const chain: unknown = new Proxy(function () {}, {
    // `await` calls `then`: reject like a failing query. Everything else keeps chaining.
    get: (_target, property) =>
      property === "then"
        ? (_resolve: unknown, reject: (reason: unknown) => void) => reject(failure())
        : chain,
    apply: () => chain,
  });
  return chain as PostgresJsDatabase;
}

function printable(error: unknown): string {
  const own = error instanceof Error ? Object.getOwnPropertyNames(error) : [];
  return [
    String(error),
    error instanceof Error ? error.stack : "",
    JSON.stringify(error, own),
    inspect(error, { depth: null, showHidden: true }),
  ].join("\n");
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("modules that touch the database", () => {
  const files = productionFiles(SRC).map((path) => relative(SRC, path).split("\\").join("/"));
  const touching = files.filter((file) =>
    TOUCHES_DATABASE.test(readFileSync(join(SRC, file), "utf8")),
  );

  it("are exactly the known repositories and composition roots", () => {
    // A new file that touches the database fails here, so it is reviewed: put its queries in a
    // repository created with `guardRepository` and add it to the lists above.
    expect(touching.sort()).toEqual([...REPOSITORY_MODULES, ...COMPOSITION_ROOTS].sort());
  });

  it("run queries only inside repositories", () => {
    const offenders = files.filter(
      (file) =>
        !REPOSITORY_MODULES.includes(file) &&
        file !== "lib/db.ts" &&
        RUNS_QUERIES.test(readFileSync(join(SRC, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

describe("every repository against a failing database", () => {
  it("control: the harness detects an unguarded repository", async () => {
    const db = failingDatabase();
    const unguarded = {
      async find() {
        return await db.select();
      },
    };
    const error = await rejection(unguarded.find());
    expect(error).toBeInstanceOf(DrizzleQueryError);
    expect(printable(error)).toContain(MARKER);
  });

  for (const file of REPOSITORY_MODULES) {
    it(`${file}: every method rejects with a sanitized error`, async () => {
      const exported = await LOAD[file]();
      const factories = Object.entries(exported).filter(
        ([name, value]) =>
          /^create[A-Z]/.test(name) && typeof value === "function" && value.length === 1,
      );
      expect(factories.length).toBeGreaterThan(0);

      for (const [, factory] of factories) {
        const repository = (factory as (db: PostgresJsDatabase) => Record<string, unknown>)(
          failingDatabase(),
        );
        const methods = Object.entries(repository).filter(
          ([, value]) => typeof value === "function",
        );
        expect(methods.length).toBeGreaterThan(0);

        for (const [name, method] of methods) {
          const error = await rejection(
            (method as (...args: unknown[]) => Promise<unknown>)(ID, ID, {}),
          );
          expect(error, `${file} ${name} must reject`).toBeInstanceOf(DatabaseError);
          expect(
            printable(error),
            `${file} ${name} must not expose the failing query`,
          ).not.toContain(MARKER);
        }
      }
    });
  }
});
