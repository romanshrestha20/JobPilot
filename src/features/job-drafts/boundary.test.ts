import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}
const read = (path: string) => readFileSync(path, "utf8");
const importsOf = (source: string) =>
  [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);

const ROOT = "src/features/job-drafts";
const files = sourceFiles(ROOT);
// Persistence, the adapter that reads other modules, the public entry and test kits.
const PERSISTENCE = new Set([`${ROOT}/schema.ts`, `${ROOT}/repository.ts`]);
const OUTER = new Set([`${ROOT}/sources.ts`, `${ROOT}/index.ts`]);
const isTestKit = (file: string) => file.endsWith(".testkit.ts");
const pure = files.filter((f) => f.includes("/domain/") || f.includes("/application/"));

describe("job-drafts architecture", () => {
  it("domain and application import no database, schema, Drizzle, framework or UI code", () => {
    expect(pure.length).toBeGreaterThan(5);
    for (const file of pure) {
      for (const specifier of importsOf(read(file))) {
        expect(specifier, file).not.toMatch(
          /^@\/lib\/(db|schema|env|queue)$|drizzle|^postgres$|^next(\/|$)|^react|server-only|pg-boss/,
        );
      }
    }
  });

  it("domain and application import no other feature", () => {
    for (const file of pure) {
      for (const specifier of importsOf(read(file))) {
        expect(specifier, file).not.toMatch(/^@\/features\//);
      }
    }
  });

  it("only the adapter and the public entry read other features, and only through public entries", () => {
    for (const file of files) {
      if (isTestKit(file)) continue;
      const features = importsOf(read(file)).filter((s) => s.startsWith("@/features/"));
      if (file === `${ROOT}/schema.ts`) {
        expect(features).toEqual(["@/features/job-intake/schema"]);
      } else if (file === `${ROOT}/sources.ts`) {
        expect(features.sort()).toEqual([
          "@/features/candidate-profile/reader",
          "@/features/job-analysis",
          "@/features/job-intake/reader",
        ]);
      } else {
        expect(features, file).toEqual([]);
      }
    }
  });

  it("only persistence touches the database or Drizzle", () => {
    for (const file of files) {
      if (PERSISTENCE.has(file) || OUTER.has(file) || isTestKit(file)) continue;
      for (const specifier of importsOf(read(file))) {
        expect(specifier, file).not.toMatch(/^@\/lib\/(db|schema)$|drizzle/);
      }
    }
  });

  it("never touches the demo provider or the configured (possibly remote) gateway", () => {
    for (const file of files) {
      if (isTestKit(file)) continue;
      const source = read(file);
      for (const specifier of importsOf(source)) {
        expect(specifier, file).not.toMatch(
          /demo-provider|^@\/lib\/ai$|^@\/lib\/ai\/(factory|index)$/,
        );
      }
      expect(source, file).not.toMatch(/createConfiguredGateway|createDemoProvider/);
    }
  });
});

describe("drafts UI boundaries", () => {
  const DIR = "src/app/(app)/jobs/[id]/_drafts";
  const uiFiles = readdirSync(DIR).filter((n) => /\.tsx?$/.test(n) && !/\.test\./.test(n));

  it("the UI imports no candidate-profile code, so it can never read profile data itself", () => {
    for (const name of uiFiles) {
      for (const specifier of importsOf(read(join(DIR, name)))) {
        expect(specifier, name).not.toMatch(/candidate-profile|candidate_skill|job-analysis/);
      }
    }
  });

  it("only the action touches identity, and only to authenticate", () => {
    for (const name of uiFiles) {
      const identity = importsOf(read(join(DIR, name))).filter((s) => s.includes("identity"));
      if (name === "actions.ts") expect(identity).toEqual(["@/features/identity/server"]);
      else expect(identity, name).toEqual([]);
    }
  });

  it("client components import no server code, database, environment or queue", () => {
    for (const name of uiFiles) {
      const source = read(join(DIR, name));
      if (!source.startsWith('"use client"')) continue;
      for (const specifier of importsOf(source)) {
        expect(specifier, name).not.toMatch(/^@\/lib\/(db|env|queue)$|\.\/server$|pg-boss/);
      }
    }
  });
});
