import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src/features/candidate-onboarding");

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : path.endsWith(".ts") ? [path] : [];
  });
}

describe("candidate-onboarding boundaries", () => {
  it("keeps Phase 1A contracts independent of framework, database and providers", () => {
    for (const file of sourceFiles(ROOT)) {
      if (file.endsWith(".test.ts") || file.endsWith(".testkit.ts")) continue;
      if (
        file.endsWith("/repository.ts") ||
        file.endsWith("/runtime.ts") ||
        file.endsWith("/schema.ts") ||
        file.endsWith("/apply.ts")
      )
        continue;
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/from ["']next\//);
      expect(source, file).not.toMatch(/from ["']react["']/);
      expect(source, file).not.toMatch(/@\/lib\/(db|schema|queue)/);
      expect(source, file).not.toMatch(/gemini-provider|ollama-provider|demo-provider/);
    }
  });
});
