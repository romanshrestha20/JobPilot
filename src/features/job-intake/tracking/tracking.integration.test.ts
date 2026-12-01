import { drizzle } from "drizzle-orm/postgres-js";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSafeTestDatabaseUrl } from "@/test/database-guard";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { createJobRepository } from "../repository";
import { applicationEvent, applicationInterview, applicationNote, jobPosting } from "../schema";
import { createJobService } from "../service";
import { createTrackingRepository } from "./repository";
import { createTrackingService } from "./service";

let db: TestDatabase;
let close: () => Promise<void>;
let jobs: ReturnType<typeof createJobService>;
let tracking: ReturnType<typeof createTrackingService>;
let trackingRepository: ReturnType<typeof createTrackingRepository>;
let alice: { id: string };
let bob: { id: string };
let carol: { id: string };
const createdUsers: string[] = [];

const input = { title: "Backend engineer", company: "Acme", description: "Build services." };

async function createJob(user: { id: string }, overrides: Record<string, unknown> = {}) {
  const result = await jobs.createMyJob(user, { ...input, ...overrides }, { allowDuplicate: true });
  if (!result.ok) throw new Error("setup failed");
  return result.job;
}

async function setStatus(user: { id: string }, jobId: string, status: string) {
  const result = await jobs.updateMyJobStatus(user, jobId, { status });
  if (!result.ok) throw new Error("status change failed");
  return result.job;
}

const storedJob = async (jobId: string) =>
  (await db.select().from(jobPosting).where(eq(jobPosting.id, jobId)))[0];

const dbToday = async () =>
  (await db.execute<{ today: string }>(sql`select current_date::text as today`))[0].today;

/** A day relative to the database's own `current_date`, as `YYYY-MM-DD`. */
async function dayFromToday(offset: number) {
  const rows = await db.execute<{ day: string }>(
    sql`select (current_date + ${offset}::int)::text as day`,
  );
  return rows[0].day;
}

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  const jobRepository = createJobRepository(db);
  jobs = createJobService(jobRepository);
  trackingRepository = createTrackingRepository(db);
  tracking = createTrackingService(
    trackingRepository,
    async (userId, jobId) => (await jobRepository.findForUser(userId, jobId)) !== null,
  );
  alice = await createTestUser(db, "track-alice");
  bob = await createTestUser(db, "track-bob");
  carol = await createTestUser(db, "track-carol");
  createdUsers.push(alice.id, bob.id, carol.id);
});

afterAll(async () => {
  for (const id of createdUsers) await db.execute(sql`delete from "user" where id = ${id}`);
  await close();
});

describe("status history (real PostgreSQL)", () => {
  it("records each real change, newest first, and nothing for a repeat", async () => {
    const job = await createJob(alice);
    await setStatus(alice, job.id, "applied");
    await setStatus(alice, job.id, "applied"); // same status again
    await setStatus(alice, job.id, "interviewing");
    await setStatus(alice, job.id, "rejected");

    const { history } = await tracking.getTracking(alice, job.id);
    expect(history.map((change) => [change.fromStatus, change.toStatus])).toEqual([
      ["interviewing", "rejected"],
      ["applied", "interviewing"],
      ["saved", "applied"],
    ]);
    expect((await storedJob(job.id)).status).toBe("rejected");
  });

  it("is invisible to other users", async () => {
    const job = await createJob(alice);
    await setStatus(alice, job.id, "applied");
    expect(await tracking.getTracking(bob, job.id)).toEqual({
      notes: [],
      history: [],
      interviews: [],
    });
  });

  it("writes nothing when the status is invalid or the job is not the user's", async () => {
    const job = await createJob(alice);
    await jobs.updateMyJobStatus(alice, job.id, { status: "hired" });
    expect(await jobs.updateMyJobStatus(bob, job.id, { status: "applied" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(
      await db.select().from(applicationEvent).where(eq(applicationEvent.jobId, job.id)),
    ).toEqual([]);
    expect((await storedJob(job.id)).status).toBe("saved");
  });

  it("keeps a consistent chain when changes arrive at the same moment", async () => {
    // Its own pool: the shared test connection would run the transactions one after another.
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 8, onnotice: () => {} });
    try {
      const busyJobs = createJobService(createJobRepository(drizzle(client)));
      const job = await createJob(alice);
      const sequence = [
        "applied",
        "interviewing",
        "offered",
        "rejected",
        "withdrawn",
        "applied",
        "interviewing",
        "offered",
      ];
      await Promise.all(
        sequence.map((status) => busyJobs.updateMyJobStatus(alice, job.id, { status })),
      );

      const events = await db
        .select()
        .from(applicationEvent)
        .where(eq(applicationEvent.jobId, job.id))
        .orderBy(applicationEvent.createdAt, applicationEvent.id);
      expect(events.length).toBeGreaterThan(0);
      expect(events[0].fromStatus).toBe("saved");
      for (let i = 1; i < events.length; i++) {
        expect(events[i].fromStatus).toBe(events[i - 1].toStatus);
      }
      expect(events.at(-1)!.toStatus).toBe((await storedJob(job.id)).status);
    } finally {
      await client.end();
    }
  });
});

describe("applied date (real PostgreSQL)", () => {
  it("is filled in by the first move to applied, and only then", async () => {
    const job = await createJob(alice);
    expect((await storedJob(job.id)).appliedOn).toBeNull();

    await setStatus(alice, job.id, "interviewing");
    expect((await storedJob(job.id)).appliedOn).toBeNull();

    await setStatus(alice, job.id, "applied");
    expect((await storedJob(job.id)).appliedOn).toBe(await dbToday());

    // A date chosen by the owner survives moving away and back.
    await tracking.updateDates(alice, job.id, { appliedOn: "2026-01-05", followUpOn: "" });
    await setStatus(alice, job.id, "saved");
    await setStatus(alice, job.id, "applied");
    expect((await storedJob(job.id)).appliedOn).toBe("2026-01-05");
  });
});

describe("dates (real PostgreSQL)", () => {
  it("stores both dates, changes updated_at and clears them when emptied", async () => {
    const job = await createJob(alice);
    const before = (await storedJob(job.id)).updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 15));

    const saved = await tracking.updateDates(alice, job.id, {
      appliedOn: "2026-03-01",
      followUpOn: "2026-03-15",
    });
    expect(saved).toEqual({ ok: true, appliedOn: "2026-03-01", followUpOn: "2026-03-15" });
    const row = await storedJob(job.id);
    expect(row).toMatchObject({ appliedOn: "2026-03-01", followUpOn: "2026-03-15" });
    expect(row.updatedAt.getTime()).toBeGreaterThan(before.getTime());

    await tracking.updateDates(alice, job.id, { appliedOn: "", followUpOn: "" });
    expect(await storedJob(job.id)).toMatchObject({ appliedOn: null, followUpOn: null });
  });

  it("never changes another user's job, and answers like a missing job", async () => {
    const job = await createJob(alice);
    await tracking.updateDates(alice, job.id, { appliedOn: "2026-03-01", followUpOn: "" });
    const snapshot = await storedJob(job.id);

    expect(await tracking.updateDates(bob, job.id, { appliedOn: "2027-01-01" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await tracking.updateDates(bob, job.id, { appliedOn: "not a date" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await storedJob(job.id)).toEqual(snapshot);
  });

  it("rejects dates outside the range in SQL too", async () => {
    const job = await createJob(alice);
    for (const column of ["applied_on", "follow_up_on"]) {
      for (const day of ["1999-12-31", "2101-01-01"]) {
        await expect(
          db.execute(sql`update job_posting set ${sql.raw(column)} = ${day} where id = ${job.id}`),
        ).rejects.toMatchObject({ cause: { code: "23514" } });
      }
    }
  });
});

describe("notes (real PostgreSQL)", () => {
  it("adds and lists notes newest first, for their owner only", async () => {
    const job = await createJob(alice);
    await tracking.addNote(alice, job.id, { body: "first" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await tracking.addNote(alice, job.id, { body: "second\nline" });

    const { notes } = await tracking.getTracking(alice, job.id);
    expect(notes.map((note) => note.body)).toEqual(["second\nline", "first"]);
    expect((await tracking.getTracking(bob, job.id)).notes).toEqual([]);
  });

  it("keeps tags and markup as plain text", async () => {
    const job = await createJob(alice);
    await tracking.addNote(alice, job.id, { body: "<img src=x onerror=alert(1)> & more" });
    expect((await tracking.getTracking(alice, job.id)).notes[0].body).toBe(
      "<img src=x onerror=alert(1)> & more",
    );
  });

  it("refuses notes on another user's job and stores nothing", async () => {
    const job = await createJob(alice);
    expect(await tracking.addNote(bob, job.id, { body: "sneaky" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(
      await db.select().from(applicationNote).where(eq(applicationNote.jobId, job.id)),
    ).toEqual([]);
  });

  it("lets only the owner delete a note, and only through the right job", async () => {
    const job = await createJob(alice);
    const other = await createJob(alice, { title: "Other" });
    const added = await tracking.addNote(alice, job.id, { body: "keep me" });
    if (!added.ok) throw new Error("setup failed");

    expect(await tracking.deleteNote(bob, job.id, added.note.id)).toBe(false);
    expect(await tracking.deleteNote(alice, other.id, added.note.id)).toBe(false);
    expect((await tracking.getTracking(alice, job.id)).notes).toHaveLength(1);

    expect(await tracking.deleteNote(alice, job.id, added.note.id)).toBe(true);
    expect((await tracking.getTracking(alice, job.id)).notes).toEqual([]);
  });

  it("stops at the cap, also when requests arrive at the same moment", async () => {
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 8, onnotice: () => {} });
    try {
      const busy = createTrackingRepository(drizzle(client));
      const job = await createJob(alice);
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => busy.addNote(alice.id, job.id, `note ${i}`, 3)),
      );
      expect(results.filter((result) => result === "limit")).toHaveLength(9);
      expect(
        (await db.select().from(applicationNote).where(eq(applicationNote.jobId, job.id))).length,
      ).toBe(3);
    } finally {
      await client.end();
    }
  });

  it("enforces the body rules in SQL as well", async () => {
    const job = await createJob(alice);
    for (const body of ["", "   \n\t", "x".repeat(4001)]) {
      await expect(
        db.insert(applicationNote).values({ jobId: job.id, userId: alice.id, body }),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    }
  });
});

describe("interviews (real PostgreSQL)", () => {
  const round = { scheduledOn: "2026-03-02", kind: "technical" };

  it("adds and lists interviews by date, for their owner only", async () => {
    const job = await createJob(alice);
    const later = await tracking.addInterview(alice, job.id, {
      ...round,
      scheduledOn: "2026-03-09",
    });
    const earlier = await tracking.addInterview(alice, job.id, {
      ...round,
      kind: "screening",
      outcome: "passed",
      notes: "<b>Recruiter</b> call",
    });
    expect(later.ok && earlier.ok).toBe(true);

    const { interviews } = await tracking.getTracking(alice, job.id);
    expect(interviews.map((i) => [i.scheduledOn, i.kind, i.outcome])).toEqual([
      ["2026-03-02", "screening", "passed"],
      ["2026-03-09", "technical", "pending"],
    ]);
    // Markup is stored as plain text.
    expect(interviews[0].notes).toBe("<b>Recruiter</b> call");
    expect((await tracking.getTracking(bob, job.id)).interviews).toEqual([]);
  });

  it("refuses interviews on another user's job and stores nothing", async () => {
    const job = await createJob(alice);
    expect(await tracking.addInterview(bob, job.id, round)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(
      await db.select().from(applicationInterview).where(eq(applicationInterview.jobId, job.id)),
    ).toEqual([]);
  });

  it("lets only the owner change the result or delete, and only through the right job", async () => {
    const job = await createJob(alice);
    const other = await createJob(alice);
    const added = await tracking.addInterview(alice, job.id, round);
    if (!added.ok) throw new Error("setup failed");
    const id = added.interview.id;

    expect(await tracking.updateInterviewOutcome(bob, job.id, id, { outcome: "passed" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(
      await tracking.updateInterviewOutcome(alice, other.id, id, { outcome: "passed" }),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(await tracking.deleteInterview(bob, job.id, id)).toBe(false);
    expect(await tracking.deleteInterview(alice, other.id, id)).toBe(false);
    expect((await tracking.getTracking(alice, job.id)).interviews[0].outcome).toBe("pending");

    expect(
      await tracking.updateInterviewOutcome(alice, job.id, id, { outcome: "not_passed" }),
    ).toEqual({ ok: true });
    expect((await tracking.getTracking(alice, job.id)).interviews[0].outcome).toBe("not_passed");
    expect(await tracking.deleteInterview(alice, job.id, id)).toBe(true);
    expect((await tracking.getTracking(alice, job.id)).interviews).toEqual([]);
  });

  it("leaves the job status alone", async () => {
    const job = await createJob(alice);
    await setStatus(alice, job.id, "interviewing");
    await tracking.addInterview(alice, job.id, { ...round, outcome: "passed" });
    expect((await storedJob(job.id)).status).toBe("interviewing");
  });

  it("stops at the cap, also when requests arrive at the same moment", async () => {
    const url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [
      process.env.DATABASE_URL,
    ]);
    const client = postgres(url, { max: 8, onnotice: () => {} });
    try {
      const busy = createTrackingRepository(drizzle(client));
      const job = await createJob(alice);
      const input = {
        scheduledOn: "2026-03-02",
        kind: "final",
        outcome: "pending",
        notes: null,
      } as const;
      const results = await Promise.all(
        Array.from({ length: 12 }, () => busy.addInterview(alice.id, job.id, input, 3)),
      );
      expect(results.filter((result) => result === "limit")).toHaveLength(9);
      expect(
        (await db.select().from(applicationInterview).where(eq(applicationInterview.jobId, job.id)))
          .length,
      ).toBe(3);
    } finally {
      await client.end();
    }
  });

  it("enforces the rules in SQL as well", async () => {
    const job = await createJob(alice);
    const base = { jobId: job.id, userId: alice.id, scheduledOn: "2026-03-02", kind: "final" };
    for (const values of [
      { ...base, kind: "coffee" },
      { ...base, outcome: "hired" },
      { ...base, scheduledOn: "1999-12-31" },
      { ...base, notes: "   " },
      { ...base, notes: "x".repeat(2001) },
    ]) {
      await expect(db.insert(applicationInterview).values(values)).rejects.toMatchObject({
        cause: { code: "23514" },
      });
    }
    await expect(
      db.insert(applicationInterview).values({ ...base, userId: bob.id }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
  });

  it("is deleted with the job", async () => {
    const job = await createJob(alice);
    await tracking.addInterview(alice, job.id, round);
    expect(await jobs.deleteMyJob(alice, job.id)).toBeTruthy();
    expect(
      await db.select().from(applicationInterview).where(eq(applicationInterview.jobId, job.id)),
    ).toEqual([]);
  });
});

describe("ownership in the database itself", () => {
  it("rejects a note or an event that points a user at someone else's job", async () => {
    const job = await createJob(alice);
    await expect(
      db.insert(applicationNote).values({ jobId: job.id, userId: bob.id, body: "forged" }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    await expect(
      db
        .insert(applicationEvent)
        .values({ jobId: job.id, userId: bob.id, fromStatus: "saved", toStatus: "applied" }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
  });

  it("rejects impossible events", async () => {
    const job = await createJob(alice);
    const base = { jobId: job.id, userId: alice.id };
    await expect(
      db.insert(applicationEvent).values({ ...base, fromStatus: "saved", toStatus: "saved" }),
    ).rejects.toMatchObject({ cause: { code: "23514" } });
    await expect(
      db.insert(applicationEvent).values({ ...base, fromStatus: "saved", toStatus: "hired" }),
    ).rejects.toMatchObject({ cause: { code: "23514" } });
  });

  it("deletes notes and history with the job, and everything with the user", async () => {
    const job = await createJob(carol);
    await setStatus(carol, job.id, "applied");
    await tracking.addNote(carol, job.id, { body: "note" });
    expect(await jobs.deleteMyJob(carol, job.id)).toBe(true);
    expect(
      await db.select().from(applicationNote).where(eq(applicationNote.jobId, job.id)),
    ).toEqual([]);
    expect(
      await db.select().from(applicationEvent).where(eq(applicationEvent.jobId, job.id)),
    ).toEqual([]);

    const kept = await createJob(carol, { title: "Kept" });
    await setStatus(carol, kept.id, "applied");
    await tracking.addNote(carol, kept.id, { body: "note" });
    await db.execute(sql`delete from "user" where id = ${carol.id}`);
    expect(
      await db.select().from(applicationNote).where(eq(applicationNote.userId, carol.id)),
    ).toEqual([]);
    expect(
      await db.select().from(applicationEvent).where(eq(applicationEvent.userId, carol.id)),
    ).toEqual([]);
  });
});

describe("filtering (real PostgreSQL)", () => {
  let dana: { id: string };
  let eve: { id: string };
  const titles: Record<string, string> = {};

  async function setFollowUp(jobId: string, offsetDays: number | null) {
    const day = offsetDays === null ? null : await dayFromToday(offsetDays);
    await db.update(jobPosting).set({ followUpOn: day }).where(eq(jobPosting.id, jobId));
  }

  beforeAll(async () => {
    dana = await createTestUser(db, "track-dana");
    eve = await createTestUser(db, "track-eve");
    createdUsers.push(dana.id, eve.id);

    const make = async (
      key: string,
      overrides: Record<string, unknown>,
      followUp: number | null,
    ) => {
      const job = await createJob(dana, overrides);
      titles[key] = job.id;
      await setFollowUp(job.id, followUp);
      return job;
    };
    await make("overdue", { title: "Overdue role", company: "Alpha" }, -5);
    await make("today", { title: "Today role", company: "Beta" }, 0);
    await make("tomorrow", { title: "Tomorrow role", company: "Gamma" }, 1);
    await make("none", { title: "No follow-up role", company: "Delta" }, null);
    const rejected = await make("rejected", { title: "Rejected role", company: "Epsilon" }, -2);
    await setStatus(dana, rejected.id, "rejected");
    const withdrawn = await make("withdrawn", { title: "Withdrawn role", company: "Zeta" }, -2);
    await setStatus(dana, withdrawn.id, "withdrawn");
    const applied = await make("applied", { title: "Applied role", company: "Eta" }, -1);
    await setStatus(dana, applied.id, "applied");
    await make("percent", { title: "100% remote", company: "Theta" }, null);
    await make("thousand", { title: "1000 remote", company: "Iota" }, null);
    await make("underscore", { title: "a_b engineer", company: "Kappa" }, null);
    await make("plain", { title: "aXb engineer", company: "Lambda" }, null);
    // Someone else's jobs must never show up, whatever the filter.
    const foreign = await createJob(eve, { title: "Overdue role", company: "Alpha" });
    await setFollowUp(foreign.id, -5);
  });

  const idsOf = (result: { jobs: { id: string }[] }) => result.jobs.map((job) => job.id);
  const keyOf = (id: string) => Object.keys(titles).find((key) => titles[key] === id);

  it("follow-up due: today or earlier, earliest first, not closed jobs, not other users'", async () => {
    const result = await jobs.listMyJobs(dana, 1, { followUp: "due" });
    expect(idsOf(result).map(keyOf)).toEqual(["overdue", "applied", "today"]);
  });

  it("follow-up due combines with a status", async () => {
    const result = await jobs.listMyJobs(dana, 1, { followUp: "due", status: "applied" });
    expect(idsOf(result).map(keyOf)).toEqual(["applied"]);
    expect(idsOf(await jobs.listMyJobs(dana, 1, { followUp: "due", status: "rejected" }))).toEqual(
      [],
    );
  });

  it("searches title and company without regard to case", async () => {
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "OVERDUE" })).map(keyOf)).toEqual([
      "overdue",
    ]);
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "gamma" })).map(keyOf)).toEqual([
      "tomorrow",
    ]);
  });

  it("matches % and _ literally", async () => {
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "100%" })).map(keyOf)).toEqual([
      "percent",
    ]);
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "a_b" })).map(keyOf)).toEqual([
      "underscore",
    ]);
    expect(await jobs.listMyJobs(dana, 1, { query: "%" })).toMatchObject({
      jobs: [{ id: titles.percent }],
    });
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "\\" }))).toEqual([]);
  });

  it("treats a search term as data, not as SQL", async () => {
    const result = await jobs.listMyJobs(dana, 1, { query: "'; drop table job_posting; --" });
    expect(result.jobs).toEqual([]);
    expect((await jobs.listMyJobs(dana, 1)).jobs.length).toBeGreaterThan(0);
  });

  it("searches only the caller's own jobs", async () => {
    expect(idsOf(await jobs.listMyJobs(eve, 1, { query: "alpha" }))).toHaveLength(1);
    expect(idsOf(await jobs.listMyJobs(dana, 1, { query: "alpha" }))).toEqual([titles.overdue]);
  });

  it("returns the dates in the list rows", async () => {
    const { jobs: rows } = await jobs.listMyJobs(dana, 1, { query: "Applied role" });
    expect(rows[0].appliedOn).toBe(await dbToday());
    expect(rows[0].followUpOn).toBe(await dayFromToday(-1));
  });
});
