import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAccountDeletionRepository } from "./repository";
import { accountDeletionTombstone } from "./schema";
import { session, user } from "@/lib/schema";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import type { StorageProvider } from "@/lib/storage/types";

let db: TestDatabase;
let close: () => Promise<void>;

const storage: StorageProvider = {
  name: "cloudinary",
  put: async () => {},
  get: async () => null,
  delete: async () => {},
};

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
});

afterAll(async () => {
  await close();
});

describe("account deletion", () => {
  it("deactivates immediately, removes sessions, then anonymizes after the 14-day hold", async () => {
    const owner = await createTestUser(db, "account-deletion");
    const now = new Date("2026-12-17T12:00:00.000Z");
    await db.insert(session).values({
      id: `session-${owner.id}`,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      token: `token-${owner.id}`,
      createdAt: now,
      updatedAt: now,
      userId: owner.id,
    });

    const repository = createAccountDeletionRepository(db);
    const pending = await repository.request(owner.id, now);
    expect(pending?.status).toBe("pending");
    expect(pending?.purgeAt?.getTime()).toBe(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    expect(await db.select().from(session).where(eq(session.userId, owner.id))).toHaveLength(0);

    expect(await repository.purge(owner.id, new Date("2026-12-30T12:00:00.000Z"), storage)).toBe(
      false,
    );
    expect(await repository.purge(owner.id, new Date("2027-01-01T12:00:00.000Z"), storage)).toBe(
      true,
    );
    expect(await db.select().from(user).where(eq(user.id, owner.id))).toHaveLength(0);
    const [tombstone] = await db
      .select()
      .from(accountDeletionTombstone)
      .where(eq(accountDeletionTombstone.userId, owner.id));
    expect(tombstone?.emailHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
