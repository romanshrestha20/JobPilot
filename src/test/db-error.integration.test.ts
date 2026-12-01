import { inspect } from "node:util";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createProfileRepository } from "@/features/candidate-profile/repository";
import { createSkillRepository } from "@/features/candidate-profile/skills/repository";
import { createAnalysisRepository } from "@/features/job-analysis/repository";
import { createJobRepository } from "@/features/job-intake/repository";
import { jobPosting } from "@/features/job-intake/schema";
import { user } from "@/lib/schema";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { DatabaseError, sanitizeDbError } from "@/lib/db-error";

// Real repositories against the guarded `*_test` database, with real constraint violations.
// The marker stands in for personal data written into the row that PostgreSQL rejects.

const MARKER = "DB-LEAK-MARKER-e47a10";

let db: TestDatabase;
let close: () => Promise<void>;
const createdUsers: string[] = [];
const printed: string[] = [];

/** Everything a logger, a serializer or a debugger could print about an error. */
function everythingPrintable(error: unknown): string {
  const own = error instanceof Error ? Object.getOwnPropertyNames(error) : [];
  return [
    String(error),
    error instanceof Error ? error.stack : "",
    JSON.stringify(error, own),
    inspect(error, { depth: null, showHidden: true }),
  ].join("\n");
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to reject");
}

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
});

afterEach(() => {
  vi.restoreAllMocks();
  printed.length = 0;
});

afterAll(async () => {
  if (createdUsers.length > 0) await db.delete(user).where(inArray(user.id, createdUsers));
  await close();
});

async function newUser(label: string) {
  const created = await createTestUser(db, label);
  createdUsers.push(created.id);
  return created;
}

function captureConsole() {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(
        args
          .map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null })))
          .join(" "),
      );
    });
  }
}

/** The title is too long for its CHECK constraint, so the failing row contains the description. */
const BAD_JOB = {
  title: "x".repeat(201),
  company: "Acme",
  location: null,
  category: null,
  deadlineOn: null,
  sourceUrl: null,
  description: `Confidential description ${MARKER}`,
};

describe("database failures in the web request path", () => {
  it("control: the unguarded driver error contains the job text, in the message and the cause", async () => {
    const owner = await newUser("control");
    const error = await rejection(db.insert(jobPosting).values({ ...BAD_JOB, userId: owner.id }));
    expect((error as Error).message).toContain(MARKER);
    expect(everythingPrintable(error)).toContain(MARKER);
  });

  it("job repository: a rejected insert carries the SQLSTATE and constraint, not the text", async () => {
    const owner = await newUser("jobs");
    captureConsole();
    const error = await rejection(createJobRepository(db).create(owner.id, BAD_JOB));

    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ code: "23514", constraint: "job_posting_title_length" });
    expect((error as Error).cause).toBeUndefined();
    expect(everythingPrintable(error)).not.toContain(MARKER);
    expect(printed.join("\n")).not.toContain(MARKER);
    expect(await db.select().from(jobPosting).where(eq(jobPosting.userId, owner.id))).toHaveLength(
      0,
    );
  });

  it("job repository: an update that is rejected is sanitized too", async () => {
    const owner = await newUser("jobs-update");
    const repository = createJobRepository(db);
    const created = await repository.create(owner.id, { ...BAD_JOB, title: "Engineer" });
    const error = await rejection(repository.updateForUser(owner.id, created.id, BAD_JOB));
    expect(error).toBeInstanceOf(DatabaseError);
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });

  it("skill repository: evidence text does not survive a rejected insert", async () => {
    const owner = await newUser("skills");
    const error = await rejection(
      createSkillRepository(db).create(owner.id, {
        name: "Go",
        skillKey: "go",
        level: null,
        yearsOfExperience: null,
        evidence: `${MARKER} `.repeat(80),
      }),
    );
    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ code: "23514", constraint: "candidate_skill_evidence_valid" });
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });

  it("profile repository: summary text does not survive a rejected upsert", async () => {
    const owner = await newUser("profile");
    const error = await rejection(
      createProfileRepository(db).upsertForUser(owner.id, {
        summary: `${MARKER} my private summary`,
        yearsOfExperience: 99,
      }),
    );
    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ code: "23514" });
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });

  it("analysis repository: a result row with an over-long model name is sanitized", async () => {
    const owner = await newUser("analysis");
    const [job] = await db
      .insert(jobPosting)
      .values({ ...BAD_JOB, title: "Engineer", userId: owner.id })
      .returning({ id: jobPosting.id });
    const repository = createAnalysisRepository(db);
    const outcome = await repository.createPendingForUser(owner.id, job.id, {
      dailyLimit: 10,
      requestedProvider: "ollama",
    });
    if (outcome.kind !== "created") throw new Error("expected a new run");
    await repository.claim(owner.id, outcome.record.id, { reclaimBefore: new Date(0) });

    const error = await rejection(
      repository.complete(owner.id, outcome.record.id, {
        descriptionHash: "a".repeat(64),
        promptVersion: "extract-job-requirements.v1",
        provider: "ollama",
        model: `${MARKER}-`.repeat(40),
        requirements: {
          schemaVersion: 1,
          dictionaryVersion: "skills-v1",
          requiredSkills: [],
          preferredSkills: [],
          minYearsExperience: null,
          languages: [],
          workMode: null,
          locations: [],
          droppedUngrounded: 0,
        },
        droppedUngrounded: 0,
      }),
    );
    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ code: "23514", constraint: "job_analysis_text_lengths" });
    expect(everythingPrintable(error)).not.toContain(MARKER);
  });
});

describe("classification survives sanitizing", () => {
  it("a foreign key violation keeps SQLSTATE 23503 and its constraint", async () => {
    const alice = await newUser("alice");
    const bob = await newUser("bob");
    const [bobsJob] = await db
      .insert(jobPosting)
      .values({ ...BAD_JOB, title: "Engineer", userId: bob.id })
      .returning({ id: jobPosting.id });
    const error = await rejection(
      createAnalysisRepository(db).createPendingForUser(alice.id, bobsJob.id, {
        dailyLimit: 10,
        requestedProvider: "ollama",
      }),
    );
    expect(error).toMatchObject({ code: "23503", constraint: "job_analysis_job_id_user_id_fk" });
  });

  it("a unique violation from the real driver keeps SQLSTATE 23505 and its constraint", async () => {
    const owner = await newUser("unique");
    const [existing] = await db.select().from(user).where(eq(user.id, owner.id));
    const raw = await rejection(db.insert(user).values({ ...existing, id: `${owner.id}-copy` }));
    expect(raw).not.toBeInstanceOf(DatabaseError);

    const sanitized = sanitizeDbError(raw);
    expect(sanitized).toBeInstanceOf(DatabaseError);
    expect(sanitized).toMatchObject({ code: "23505" });
    expect((sanitized as DatabaseError).constraint).toMatch(/email/);
    expect(everythingPrintable(sanitized)).not.toContain(existing.email);
  });
});
