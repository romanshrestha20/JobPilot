import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVAL_OUTPUT_DIR, isFileInside } from "./paths";

let root: string;
let outside: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "jobpilot-paths-"));
  outside = mkdtempSync(join(tmpdir(), "jobpilot-outside-"));
  mkdirSync(join(root, "test-results", "ai-eval"), { recursive: true });
  writeFileSync(join(outside, "target.json"), "{}");
  // A folder inside test-results that leads out of it, and a file that does the same.
  symlinkSync(outside, join(root, "test-results", "linked-dir"));
  symlinkSync(join(outside, "target.json"), join(root, "test-results", "linked-file.json"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe("EVAL_OUTPUT_DIR", () => {
  it("is not the folder Playwright empties on every e2e run", () => {
    const config = readFileSync(join(process.cwd(), "playwright.config.ts"), "utf8");
    const playwrightDir = /outputDir:\s*"([^"]+)"/.exec(config)?.[1];
    expect(playwrightDir).toBeDefined();
    expect(isFileInside(join(EVAL_OUTPUT_DIR, "x.json"), playwrightDir!)).toBe(false);
    expect(isFileInside(join(playwrightDir!, "x.json"), EVAL_OUTPUT_DIR)).toBe(false);
  });
});

const inside = (path: string) => isFileInside(path, "test-results", root);

describe("isFileInside", () => {
  it("accepts a new or existing file under the folder, at any depth", () => {
    expect(inside("test-results/report.json")).toBe(true);
    expect(inside("test-results/ai-eval/a.json")).toBe(true);
    expect(inside("test-results/not/yet/created/a.json")).toBe(true);
    expect(inside("./test-results//ai-eval/../report.json")).toBe(true);
    expect(inside(join(root, "test-results", "abs.json"))).toBe(true);
  });

  it("refuses the folder itself, an empty path and a bare slash", () => {
    expect(inside("test-results")).toBe(false);
    expect(inside("test-results/")).toBe(false);
    expect(inside("test-results/.")).toBe(false);
    expect(inside("")).toBe(false);
    expect(inside("   ")).toBe(false);
  });

  it("refuses anything that climbs out with ..", () => {
    expect(inside("test-results/../package.json")).toBe(false);
    expect(inside("../outside.json")).toBe(false);
    expect(inside("test-results/ai-eval/../../package.json")).toBe(false);
    expect(inside("test-results/..")).toBe(false);
  });

  it("refuses an absolute path elsewhere and a sibling that only shares a prefix", () => {
    expect(inside("/tmp/review.json")).toBe(false);
    expect(inside(join(outside, "x.json"))).toBe(false);
    expect(inside("test-results-evil/x.json")).toBe(false);
    expect(inside("test-resultsx.json")).toBe(false);
  });

  it("refuses a write that a symlink would carry out of the folder", () => {
    expect(inside("test-results/linked-dir/x.json")).toBe(false);
    expect(inside("test-results/linked-dir/deep/new/x.json")).toBe(false);
    expect(inside("test-results/linked-file.json")).toBe(false);
  });

  it("does not depend on the working directory it is called from", () => {
    expect(isFileInside("test-results/a.json", "test-results", root)).toBe(true);
    expect(isFileInside("test-results/a.json", "test-results", outside)).toBe(true);
    expect(isFileInside(join(root, "package.json"), "test-results", outside)).toBe(false);
  });
});
