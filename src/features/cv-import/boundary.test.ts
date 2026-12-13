import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mjs)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}
const read = (path: string) => readFileSync(path, "utf8");
const importsOf = (source: string) =>
  [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);

const ROOT = "src/features/cv-import";
const files = sourceFiles(ROOT).filter((f) => !f.endsWith(".testkit.ts"));
const pure = files.filter((f) => f.includes("/domain/") || f.includes("/application/"));

describe("cv-import architecture (ADR 0017)", () => {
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

  it("imports no other feature: it never reads or writes profile data itself", () => {
    for (const file of files) {
      expect(
        importsOf(read(file)).filter((s) => s.startsWith("@/features/")),
        file,
      ).toEqual([]);
    }
  });

  it("reaches a model only through the local-only CV gateway, never the configured provider", () => {
    for (const file of files) {
      const source = read(file);
      expect(source, file).not.toMatch(/createConfiguredGateway|gemini|createGeminiProvider/i);
    }
    expect(read(`${ROOT}/processing.ts`)).toMatch(/getGateway: createLocalCvGateway/);
  });

  it("keeps the PDF parser out of the web entry", () => {
    const web = read(`${ROOT}/index.ts`);
    expect(importsOf(web).some((s) => s.includes("parsing") || s.includes("processing"))).toBe(
      false,
    );
    expect(importsOf(read(`${ROOT}/parsing/pdf-text.worker.mjs`))).toEqual([
      "node:worker_threads",
      "pdfjs-dist/legacy/build/pdf.mjs",
    ]);
  });

  it("is imported by the worker only through processing.ts, and by nothing else outside the app", () => {
    const worker = read("src/worker/index.ts");
    expect(importsOf(worker).filter((s) => s.startsWith("@/features/cv-import"))).toEqual([
      "@/features/cv-import/processing",
    ]);
  });

  it("queue payloads carry ids only", () => {
    const queue = read(`${ROOT}/application/cv-queue.ts`);
    expect(queue).toMatch(/z\.strictObject\(\{\s*documentId: z\.uuid\(\),\s*userId:/);
  });
});
