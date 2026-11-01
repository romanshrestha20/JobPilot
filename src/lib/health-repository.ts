import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "./db-error";

/** The one query of the health probe: can this process reach PostgreSQL? */
export function createHealthRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async ping(): Promise<void> {
      await db.execute(sql`select 1`);
    },
  });
}
