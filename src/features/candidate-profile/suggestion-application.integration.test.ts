import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { candidateProfile, candidateSkill } from "./schema";
import { createSharedProfileSuggestionApplication } from "./suggestion-application";

let db: TestDatabase;
let close: () => Promise<void>;
let userId: string;
let concurrentUserId: string;

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  ({ id: userId } = await createTestUser(db, "suggestion-application"));
  ({ id: concurrentUserId } = await createTestUser(db, "suggestion-concurrent"));
});

afterAll(async () => {
  if (!db || !userId || !concurrentUserId) return;
  await db.execute(sql`delete from "user" where id in (${userId}, ${concurrentUserId})`);
  await close();
});

const skillSuggestion = (baseRevision: bigint, idempotencyKey = "cv:skill:typescript") => ({
  source: "cv" as const,
  idempotencyKey,
  baseRevision,
  operation: "add" as const,
  provenance: { sourceId: "cv-1", evidence: "Synthetic CV evidence" },
  target: "skill" as const,
  value: { name: "TypeScript", level: "advanced" as const, yearsOfExperience: 3 },
});

describe("shared profile suggestion application (real PostgreSQL)", () => {
  it("applies a validated batch once and reports a repeated duplicate", async () => {
    const application = createSharedProfileSuggestionApplication(db);
    const first = await application.apply(userId, [skillSuggestion(BigInt(0))]);
    const second = await application.apply(userId, [skillSuggestion(first.revision)]);

    expect(first.kind).toBe("applied");
    expect(first.applied).toEqual(["cv:skill:typescript"]);
    expect(second.duplicates).toEqual(["cv:skill:typescript"]);
    expect(
      await db.select().from(candidateSkill).where(eq(candidateSkill.userId, userId)),
    ).toHaveLength(1);
  });

  it("rejects stale batches without modifying the profile", async () => {
    const application = createSharedProfileSuggestionApplication(db);
    const before = await db
      .select({ revision: candidateProfile.revision })
      .from(candidateProfile)
      .where(eq(candidateProfile.userId, userId));
    const result = await application.apply(userId, [skillSuggestion(BigInt(0), "ai:stale:skill")]);

    expect(result.kind).toBe("stale");
    expect(
      await db
        .select({ revision: candidateProfile.revision })
        .from(candidateProfile)
        .where(eq(candidateProfile.userId, userId)),
    ).toEqual(before);
  });

  it("keeps ownership scoped and rolls back a batch when a later insert fails", async () => {
    const application = createSharedProfileSuggestionApplication(db);
    const before = await db
      .select({ count: sql<number>`count(*)` })
      .from(candidateSkill)
      .where(and(eq(candidateSkill.userId, userId)));
    const result = await application.apply(userId, [
      skillSuggestion(BigInt(1), "ai:rollback:skill"),
      {
        ...skillSuggestion(BigInt(1), "ai:rollback:invalid"),
        value: { name: "", level: "advanced" as const, yearsOfExperience: 3 },
      },
    ]);

    expect(result.kind).toBe("invalid");
    expect(
      await db
        .select({ count: sql<number>`count(*)` })
        .from(candidateSkill)
        .where(eq(candidateSkill.userId, userId)),
    ).toEqual(before);
  });

  it("serializes concurrent first writes and rejects the stale loser", async () => {
    const application = createSharedProfileSuggestionApplication(db);
    const make = (name: string, key: string) => ({
      ...skillSuggestion(BigInt(0), key),
      value: { name, level: "advanced" as const, yearsOfExperience: 2 },
    });
    const results = await Promise.all([
      application.apply(concurrentUserId, [make("Rust", "ai:concurrent:rust")]),
      application.apply(concurrentUserId, [make("Go", "ai:concurrent:go")]),
    ]);

    expect(results.filter((result) => result.kind === "applied")).toHaveLength(1);
    expect(results.filter((result) => result.kind === "stale")).toHaveLength(1);
  });
});
