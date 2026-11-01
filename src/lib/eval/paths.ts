import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Resolves a path through symlinks even when the file or folders do not exist yet: the nearest
 * existing ancestor is resolved for real and the rest is appended. That is where a write would
 * land.
 */
function landing(path: string): string {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest.unshift(relative(parent, existing));
    existing = parent;
  }
  return resolve(realpathSync(existing), ...rest);
}

/**
 * Where evaluation reports and review sheets go (git-ignored). Not `test-results/`: Playwright
 * empties that folder at the start of every `pnpm test:e2e`, which deleted a holdout run's files.
 */
export const EVAL_OUTPUT_DIR = "eval-results";

const escapes = (rel: string) =>
  rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/**
 * True only when writing `path` would create or replace a file strictly inside `dir`. `..`, an
 * absolute path elsewhere, a sibling that merely shares a prefix (`test-results-evil/`), and a
 * symlink (a folder or the file itself) that leads out of `dir` are all refused.
 */
export function isFileInside(path: string, dir: string, cwd: string = process.cwd()): boolean {
  if (path.trim() === "") return false;
  const lexical = relative(resolve(cwd, dir), resolve(cwd, path));
  if (escapes(lexical)) return false;
  return !escapes(relative(landing(resolve(cwd, dir)), landing(resolve(cwd, path))));
}
