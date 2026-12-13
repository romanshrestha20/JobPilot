import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { StorageError, type StorageProvider, isValidObjectKey } from "./types";

/**
 * A directory on this machine, for development and tests only (refused in production by
 * `env-schema.ts`). Files are written owner-readable only and never served over HTTP.
 */
export function createLocalStorage(rootDir: string): StorageProvider {
  const root = resolve(rootDir);

  const pathOf = (key: string) => {
    if (!isValidObjectKey(key)) throw new StorageError("invalid_key");
    const path = resolve(join(root, key));
    // Defence in depth: the pattern already excludes dot segments.
    if (!path.startsWith(root + sep)) throw new StorageError("invalid_key");
    return path;
  };

  return {
    name: "local",

    async put(key, body) {
      const path = pathOf(key);
      try {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        // `wx`: a generated key is never reused, so an existing file means something is wrong.
        await writeFile(path, body, { mode: 0o600, flag: "wx" });
      } catch {
        throw new StorageError("unavailable");
      }
    },

    async get(key, maxBytes) {
      const path = pathOf(key);
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw new StorageError("unavailable");
      }
      if (size > maxBytes) throw new StorageError("too_large");
      try {
        return new Uint8Array(await readFile(path));
      } catch {
        throw new StorageError("unavailable");
      }
    },

    async delete(key) {
      const path = pathOf(key);
      try {
        await rm(path, { force: true });
      } catch {
        throw new StorageError("unavailable");
      }
    },
  };
}
