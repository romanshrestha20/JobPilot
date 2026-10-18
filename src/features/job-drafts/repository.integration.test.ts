import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobPosting } from "@/features/job-intake/schema";
import { assertSafeTestDatabaseUrl } from "@/test/database-guard";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import type { CvContent } from "./domain/output";
import { createDraftRepository } from "./repository";
import { jobDraft } from "./schema";

let db: TestDatabase;
let close: () => Promise<void>;
let repository: ReturnType<typeof createDraftRepository>;
let alice: { id: string };
let bob: { id: string };
const createdUsers: string[] = [];

const content: CvContent = {
  schemaVersion: 1,
  kind: "cv_tailoring",
  summary: { text: "Backend engineer.", cites: ["headline"] },
  skills: ["TypeScript"],
  bullets: [],
};
const result = {
  sourceAnalysisId: "33333333-3333-4333-8333-333333333333",
  inputHash: "a".repeat(64),
  promptVersion: "draft-cv-tailoring.v1",
  provider: "ollama" as const,
  model: "qwen-test",
  content,
  droppedUnsupported: 0,
};

async function newJob(userId: string, title = "Engineer") {
  const [job] = await db
    .insert(jobPosting)
    .values({ userId, title, company: "Acme", description: "A job." })
    .returning({ id: jobPosting.id });
  return job.id;
}

async function pendingRun(
  userId: string,
  jobId: string,
  kind: "cv_tailoring" | "cover_letter" = "cv_tailoring",
) {
  const outcome = await repository.createPendingForUser(userId, jobId, { kind, dailyLimit: 1000 });
  if (outcome.kind !== "created") throw new Error("expected a new run");
  return outcome.record;
}

const stored = async (id: string) =>
  (await db.select().from(jobDraft).where(eq(jobDraft.id, id)))[0];

const longAgo = new Date(Date.now() + 3_600_000); // "reclaim anything idle until an hour from now"

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  repository = createDraftRepository(db);
  alice = await createTestUser(db, "draft-alice");
  bob = await createTestUser(db, "draft-bob");
  createdUsers.push(alice.id, bob.id);
});

afterAll(async () => {
  for (const id of createdUsers) await db.execute(sql`delete from "user" where id = ${id}`);
  await close();
});

describe("creating runs", () => {
  it("creates one pending run per job and kind, and returns the active one on a repeat", async () => {
    const jobId = await newJob(alice.id);
    const first = await repository.createPendingForUser(alice.id, jobId, {
      kind: "cv_tailoring",
      dailyLimit: 100,
    });
    expect(first).toMatchObject({ kind: "created", record: { status: "pending", attempts: 0 } });

    const again = await repository.createPendingForUser(alice.id, jobId, {
      kind: "cv_tailoring",
      dailyLimit: 100,
    });
    expect(again).toMatchObject({ kind: "already_active" });
    if (first.kind === "created" && again.kind === "already_active") {
      expect(again.record.id).toBe(first.record.id);
    }

    // The other kind is independent.
    expect(
      await repository.createPendingForUser(alice.id, jobId, {
        kind: "cover_letter",
        dailyLimit: 100,
      }),
    ).toMatchObject({ kind: "created" });
  });

  it("creates exactly one run when requests arrive at the same moment", async () => {
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 10, onnotice: () => {} });
    try {
      const busy = createDraftRepository(drizzle(client));
      const jobId = await newJob(alice.id);
      const outcomes = await Promise.all(
        Array.from({ length: 12 }, () =>
          busy.createPendingForUser(alice.id, jobId, { kind: "cv_tailoring", dailyLimit: 1000 }),
        ),
      );
      expect(outcomes.filter((o) => o.kind === "created")).toHaveLength(1);
      expect(outcomes.filter((o) => o.kind === "already_active")).toHaveLength(11);
      expect((await db.select().from(jobDraft).where(eq(jobDraft.jobId, jobId))).length).toBe(1);
    } finally {
      await client.end();
    }
  });

  it("enforces the daily limit per user, not counting runs that never reached the queue", async () => {
    const user = await createTestUser(db, "draft-quota");
    createdUsers.push(user.id);
    const jobs = [await newJob(user.id), await newJob(user.id), await newJob(user.id)];
    const options = (kind: "cv_tailoring" | "cover_letter") => ({ kind, dailyLimit: 2 });

    const a = await repository.createPendingForUser(user.id, jobs[0], options("cv_tailoring"));
    const b = await repository.createPendingForUser(user.id, jobs[1], options("cv_tailoring"));
    expect([a.kind, b.kind]).toEqual(["created", "created"]);
    expect(
      await repository.createPendingForUser(user.id, jobs[2], options("cv_tailoring")),
    ).toEqual({
      kind: "quota_exceeded",
    });

    // A run that failed to enqueue does not count against the limit.
    if (a.kind === "created") await repository.fail(user.id, a.record.id, "enqueue_failed");
    expect(
      await repository.createPendingForUser(user.id, jobs[2], options("cv_tailoring")),
    ).toMatchObject({
      kind: "created",
    });
    // Another user is unaffected.
    const jobBob = await newJob(bob.id);
    expect(
      await repository.createPendingForUser(bob.id, jobBob, options("cv_tailoring")),
    ).toMatchObject({
      kind: "created",
    });
  });

  it("is backed by a unique index: a second active row for a job and kind is refused by SQL", async () => {
    const jobId = await newJob(alice.id);
    await pendingRun(alice.id, jobId);
    await expect(
      db.insert(jobDraft).values({ userId: alice.id, jobId, kind: "cv_tailoring" }),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
    // Finished runs do not block a new one.
    const [finished] = await db.select().from(jobDraft).where(eq(jobDraft.jobId, jobId));
    await repository.fail(alice.id, finished.id, "timeout");
    await expect(pendingRun(alice.id, jobId)).resolves.toMatchObject({ status: "pending" });
  });
});

describe("ownership", () => {
  it("lets no other user read or change a run, and leaves it untouched", async () => {
    const jobId = await newJob(alice.id);
    const run = await pendingRun(alice.id, jobId);
    const before = await stored(run.id);

    expect(await repository.findForUser(bob.id, run.id)).toBeNull();
    expect(await repository.claim(bob.id, run.id, { reclaimBefore: longAgo })).toBeNull();
    expect(await repository.fail(bob.id, run.id, "timeout")).toBeNull();
    expect(await repository.saveEdit(bob.id, run.id, "mine")).toBeNull();
    const claimed = await repository.claim(alice.id, run.id, { reclaimBefore: longAgo });
    expect(claimed).not.toBeNull();
    expect(await repository.release(bob.id, run.id, 1)).toBeNull();
    expect(await repository.complete(bob.id, run.id, result)).toBeNull();
    expect(await repository.latestForJob(bob.id, jobId)).toEqual({
      cv_tailoring: { latest: null, latestCompleted: null },
      cover_letter: { latest: null, latestCompleted: null },
    });
    expect((await stored(run.id)).status).toBe("processing");
    expect(before.status).toBe("pending");
  });

  it("refuses, in the database, a run that names another user's job", async () => {
    const jobId = await newJob(alice.id);
    await expect(
      db.insert(jobDraft).values({ userId: bob.id, jobId, kind: "cv_tailoring" }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      repository.createPendingForUser(bob.id, jobId, { kind: "cv_tailoring", dailyLimit: 100 }),
    ).rejects.toMatchObject({ code: "23503" });
  });
});

describe("transitions", () => {
  it("moves pending to processing to completed, and nothing moves it back", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    const claimed = await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) });
    expect(claimed).toMatchObject({ status: "processing", attempts: 1 });
    // A live attempt cannot be claimed by a duplicate delivery.
    expect(await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) })).toBeNull();

    const done = await repository.complete(alice.id, run.id, result);
    expect(done).toMatchObject({
      status: "completed",
      provider: "ollama",
      model: "qwen-test",
      inputHash: "a".repeat(64),
    });
    expect(await repository.complete(alice.id, run.id, result)).toBeNull();
    expect(await repository.fail(alice.id, run.id, "timeout")).toBeNull();
    expect(await repository.release(alice.id, run.id, 1)).toBeNull();
    expect(await repository.claim(alice.id, run.id, { reclaimBefore: longAgo })).toBeNull();
  });

  it("reclaims a run only after it has been idle, and releases only the attempt that holds it", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) });
    expect(await repository.release(alice.id, run.id, 99)).toBeNull();
    expect(await repository.release(alice.id, run.id, 1)).toMatchObject({ status: "pending" });
    expect(await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) })).toMatchObject({
      attempts: 2,
    });
    // Idle long enough: a later delivery may take it over.
    expect(await repository.claim(alice.id, run.id, { reclaimBefore: longAgo })).toMatchObject({
      attempts: 3,
    });
  });

  it("lets only one of several simultaneous claims win", async () => {
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 8, onnotice: () => {} });
    try {
      const busy = createDraftRepository(drizzle(client));
      const run = await pendingRun(alice.id, await newJob(alice.id));
      const claims = await Promise.all(
        Array.from({ length: 8 }, () =>
          busy.claim(alice.id, run.id, { reclaimBefore: new Date(0) }),
        ),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect((await stored(run.id)).attempts).toBe(1);
    } finally {
      await client.end();
    }
  });

  it("saves and clears an edit only on a completed draft", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    expect(await repository.saveEdit(alice.id, run.id, "too early")).toBeNull();
    await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) });
    await repository.complete(alice.id, run.id, result);
    expect(await repository.saveEdit(alice.id, run.id, "my words")).toMatchObject({
      editedText: "my words",
    });
    expect((await stored(run.id)).content).toEqual(content); // the generated draft is kept
    expect(await repository.saveEdit(alice.id, run.id, null)).toMatchObject({ editedText: null });
  });

  it("lists stale runs by id only and fails one only if it has not changed since", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    const stale = await repository.listStale({
      pendingBefore: longAgo,
      processingBefore: longAgo,
      limit: 1000,
    });
    const mine = stale.find((s) => s.id === run.id);
    expect(mine).toEqual({ id: run.id, userId: alice.id, status: "pending", attempts: 0 });
    expect(Object.keys(mine!).sort()).toEqual(["attempts", "id", "status", "userId"]);

    expect(
      await repository.failIfStale(alice.id, run.id, "enqueue_failed", new Date(0)),
    ).toBeNull(); // changed after that moment
    expect(await repository.failIfStale(alice.id, run.id, "enqueue_failed", longAgo)).toMatchObject(
      {
        status: "failed",
        failureCode: "enqueue_failed",
      },
    );
    expect(await repository.failIfStale(bob.id, run.id, "enqueue_failed", longAgo)).toBeNull();
  });
});

describe("constraints", () => {
  it("never accepts a provider other than Ollama, so demo output cannot be stored as a draft", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) });
    for (const provider of ["demo", "openai", ""]) {
      await expect(
        db.execute(
          sql`update job_draft set status = 'completed', provider = ${provider} where id = ${run.id}`,
        ),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    }
  });

  it("keeps status, content, failure code and provenance consistent", async () => {
    const jobId = await newJob(alice.id);
    const bad: [string, string][] = [
      ["content on a pending run", `content = '{"a":1}'::jsonb`],
      ["completed without content", `status = 'completed', provider = 'ollama', model = 'm'`],
      ["a failure code on a pending run", `failure_code = 'timeout'`],
      ["failed without a code", `status = 'failed'`],
      ["an unknown failure code", `status = 'failed', failure_code = 'surprise'`],
      ["an unknown kind", `kind = 'resume'`],
      ["a malformed input hash", `input_hash = 'xyz'`],
      ["an edit on a pending run", `edited_text = 'text'`],
      ["a negative counter", `attempts = -1`],
      ["a content array", `status = 'completed', content = '[]'::jsonb, provider = 'ollama'`],
    ];
    for (const [label, assignment] of bad) {
      const run = await pendingRun(alice.id, jobId, "cover_letter").catch(async () => {
        const [row] = await db.select().from(jobDraft).where(eq(jobDraft.jobId, jobId));
        await repository.fail(alice.id, row.id, "timeout");
        return pendingRun(alice.id, jobId, "cover_letter");
      });
      await expect(
        db.execute(sql`update job_draft set ${sql.raw(assignment)} where id = ${run.id}`),
        label,
      ).rejects.toMatchObject({ cause: { code: "23514" } });
      await repository.fail(alice.id, run.id, "timeout");
    }
  });

  it("requires provenance on a completed draft", async () => {
    const run = await pendingRun(alice.id, await newJob(alice.id));
    await repository.claim(alice.id, run.id, { reclaimBefore: new Date(0) });
    await expect(
      db.execute(
        sql`update job_draft set status = 'completed', content = '{}'::jsonb, provider = 'ollama', model = 'm' where id = ${run.id}`,
      ),
    ).rejects.toMatchObject({ cause: { code: "23514" } });
  });
});

describe("cleanup", () => {
  it("deletes drafts with their job, and with their user", async () => {
    const owner = await createTestUser(db, "draft-cascade");
    const first = await newJob(owner.id);
    const second = await newJob(owner.id);
    const a = await pendingRun(owner.id, first);
    await pendingRun(owner.id, second);

    await db.delete(jobPosting).where(eq(jobPosting.id, first));
    expect(await stored(a.id)).toBeUndefined();
    expect((await db.select().from(jobDraft).where(eq(jobDraft.userId, owner.id))).length).toBe(1);

    await db.execute(sql`delete from "user" where id = ${owner.id}`);
    expect(await db.select().from(jobDraft).where(eq(jobDraft.userId, owner.id))).toEqual([]);
  });
});
