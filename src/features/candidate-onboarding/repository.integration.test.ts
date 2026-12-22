import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { onboardingMessage, onboardingSession, onboardingTurn } from "./schema";
import { createOnboardingRepository } from "./repository";

let db: TestDatabase;
let close: () => Promise<void>;
let userId: string;

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  ({ id: userId } = await createTestUser(db, "onboarding-recovery"));
});

afterAll(async () => {
  if (!db || !userId) return;
  await db.execute(sql`delete from "user" where id = ${userId}`);
  await close();
});

describe("onboarding repository recovery (real PostgreSQL)", () => {
  it("recovers a stale turn using a timestamp cutoff", async () => {
    const old = new Date(Date.now() - 120_000);
    const [session] = await db
      .insert(onboardingSession)
      .values({ userId, method: "ai", createdAt: old, updatedAt: old })
      .returning({ id: onboardingSession.id });
    const [message] = await db
      .insert(onboardingMessage)
      .values({
        sessionId: session.id,
        userId,
        role: "user",
        sequence: 0,
        content: "Synthetic onboarding message",
        createdAt: old,
      })
      .returning({ id: onboardingMessage.id });
    const [turn] = await db
      .insert(onboardingTurn)
      .values({
        sessionId: session.id,
        userId,
        userMessageId: message.id,
        createdAt: old,
      })
      .returning({ id: onboardingTurn.id });

    const recovered = await createOnboardingRepository(db).recoverStaleTurns(
      new Date(Date.now() - 90_000),
      3,
    );

    expect(recovered).toEqual({
      requeue: [{ turnId: turn.id, sessionId: session.id, userId }],
      failed: 0,
    });
  });
});
