import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Real pg-boss (a throwaway schema, dropped afterwards), real repositories and sources; the model
// is a recording stub. Runs against the guarded `*_test` database only.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: {} }));

const { candidateProfile, candidateSkill } = await import("@/features/candidate-profile/schema");
const { jobAnalysis } = await import("@/features/job-analysis/schema");
const { jobPosting } = await import("@/features/job-intake/schema");
const { CANARY, findSkillKeys } = await import("@/features/job-drafts/draft-fixtures.testkit");
const { DRAFT_QUEUE_NAME, createDraftQueue } =
  await import("@/features/job-drafts/application/draft-queue");
const { createDraftService } = await import("@/features/job-drafts/application/draft-service");
const { createDraftProcessor } = await import("@/features/job-drafts/application/process-draft");
const { createStaleRecovery } = await import("@/features/job-drafts/application/recover-stale");
const { createDraftRepository } = await import("@/features/job-drafts/repository");
const { jobDraft } = await import("@/features/job-drafts/schema");
const { createDraftSources } = await import("@/features/job-drafts/sources");
const { LocalModelRequiredError } = await import("@/lib/ai/local-gateway");
const { createLogger } = await import("@/lib/log");
const { createWorkerQueue } = await import("@/lib/queue");
const { user } = await import("@/lib/schema");
const { assertSafeTestDatabaseUrl } = await import("@/test/database-guard");
const { connectTestDatabase, createTestUser } = await import("@/test/integration-db");
const { createAnalysisWorker } = await import("./analysis-worker");

import type { AiGateway } from "@/lib/ai/types";
import type { QueueSettings } from "@/lib/queue";
import type { TestDatabase } from "@/test/integration-db";

let db: TestDatabase;
let close: () => Promise<void>;
let url: string;
let admin: ReturnType<typeof postgres>;
const schema = `pgboss_t_${randomBytes(6).toString("hex")}`;
const createdUsers: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

const FAST: QueueSettings = {
  policy: "short",
  retryLimit: 2,
  retryDelaySeconds: 1,
  retryDelayMaxSeconds: 2,
  expireInSeconds: 60,
};

const REQUIREMENTS = {
  schemaVersion: 1,
  dictionaryVersion: "skills-v1",
  requiredSkills: [{ key: "typescript", name: "TypeScript", mapped: true, quote: "TypeScript" }],
  preferredSkills: [],
  minYearsExperience: null,
  languages: [],
  workMode: null,
  locations: [],
  droppedUngrounded: 0,
};

async function seed() {
  const owner = await createTestUser(db, "draft-worker");
  createdUsers.push(owner.id);
  const [job] = await db
    .insert(jobPosting)
    .values({
      userId: owner.id,
      title: "Backend Engineer",
      company: "Acme Oy",
      location: CANARY.location,
      description: `Text ${CANARY.description}`,
    })
    .returning({ id: jobPosting.id });
  await db.insert(candidateProfile).values({
    userId: owner.id,
    headline: "Backend engineer",
    summary: `Builds reliable APIs. ${CANARY.name}`,
    location: CANARY.location,
    yearsOfExperience: 6,
  });
  await db.insert(candidateSkill).values({
    userId: owner.id,
    skillKey: "typescript",
    displayName: "TypeScript",
    evidence: "Built REST APIs in TypeScript for a payments service.",
  });
  await db.insert(jobAnalysis).values({
    userId: owner.id,
    jobId: job.id,
    status: "completed",
    descriptionHash: "b".repeat(64),
    promptVersion: "extract-job-requirements.v1",
    provider: "ollama",
    model: "qwen",
    requirements: REQUIREMENTS,
    completedAt: new Date(),
  });
  return { owner, jobId: job.id };
}

const draftOf = async (id: string) =>
  (await db.select().from(jobDraft).where(eq(jobDraft.id, id)))[0];

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/** The queue rows pg-boss itself stored for the drafts queue. */
async function queueRows(draftId: string) {
  return admin.unsafe<{ data: unknown; output: unknown; state: string; retry_count: number }[]>(
    `select data, output, state, retry_count from ${schema}.job where name = '${DRAFT_QUEUE_NAME}' and data->>'draftId' = '${draftId}'`,
  );
}

function startWorker(options: {
  getGateway: () => AiGateway;
  lines: string[];
  sourceSpy?: (name: string) => void;
}) {
  const poolClient = postgres(url, { max: 4, onnotice: () => {} });
  const poolDb = drizzle(poolClient);
  const repository = createDraftRepository(poolDb);
  const real = createDraftSources(poolDb);
  const spy = options.sourceSpy ?? (() => {});
  const sources = {
    jobHeader: async (...args: Parameters<typeof real.jobHeader>) => (
      spy("job"),
      real.jobHeader(...args)
    ),
    requirements: async (...args: Parameters<typeof real.requirements>) => (
      spy("requirements"),
      real.requirements(...args)
    ),
    profile: async (...args: Parameters<typeof real.profile>) => (
      spy("profile"),
      real.profile(...args)
    ),
  };
  const queue = createWorkerQueue({
    connectionString: url,
    maxConnections: 4,
    schema,
    onError: () => {},
  });
  const logger = createLogger((_level, line) => options.lines.push(line));
  const send = createDraftQueue({ send: (n, p, o) => queue.send(n, p, o) });
  const processor = createDraftProcessor({
    repository,
    sources,
    getGateway: options.getGateway,
    findSkillKeys,
    llmTimeoutMs: 60_000,
    logger,
  });
  const worker = createAnalysisWorker({
    queue,
    queueName: "unused.analysis",
    queueSettings: FAST,
    processor: { process: async () => ({ kind: "completed" }) },
    recovery: { recover: async () => undefined },
    additional: [
      {
        label: "draft",
        queueName: DRAFT_QUEUE_NAME,
        queueSettings: FAST,
        processor,
        recovery: createStaleRecovery({ repository, queue: send, llmTimeoutMs: 60_000, logger }),
      },
    ],
    logger,
    recoveryIntervalMs: 3_600_000,
    shutdownTimeoutMs: 5_000,
  });
  cleanups.push(async () => {
    await worker.stop();
    await poolClient.end({ timeout: 5 });
  });
  const service = createDraftService({
    repository,
    sources,
    queue: send,
    modelCheck: () => ({ ok: true }),
    logger,
  });
  return { worker, service, repository };
}

// Answers that fit the profile `seed()` creates: one skill, TypeScript, with evidence.
const answers = {
  draft_cv_tailoring: {
    schemaVersion: 1,
    summary: {
      text: "Backend engineer with 6 years of experience building reliable APIs in TypeScript.",
      cites: ["headline", "years", "skill:1"],
    },
    bullets: [
      { text: "Built REST APIs in TypeScript for a payments service.", cites: ["evidence:1"] },
    ],
  },
  draft_cover_letter: {
    schemaVersion: 1,
    paragraphs: [
      {
        text: "I am applying for the Backend Engineer role at Acme Oy. I bring 6 years of experience as a backend engineer working with TypeScript.",
        cites: ["headline", "years", "skill:1"],
      },
      // Two paragraphs, so the letter is complete and no correction call is made.
      { text: "Built REST APIs in TypeScript for a payments service.", cites: ["evidence:1"] },
    ],
  },
} as const;

/** Fails the first `failures` calls as an unavailable model, then answers for the task. */
const stubGateway = (failures = 0): AiGateway => {
  let call = 0;
  return {
    generateStructured: vi.fn(async (request) => {
      const meta = { provider: "ollama", model: "qwen-test", latencyMs: 3 };
      if (call++ < failures) return { ok: false, code: "provider_unavailable", meta } as never;
      return { ok: true, data: answers[request.task as keyof typeof answers], meta } as never;
    }),
  };
};

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  url = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, [process.env.DATABASE_URL]);
  admin = postgres(url, { max: 1, onnotice: () => {} });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup().catch(() => {});
});

afterAll(async () => {
  await admin.unsafe(`drop schema if exists ${schema} cascade`);
  await admin.end();
  if (createdUsers.length > 0) await db.delete(user).where(inArray(user.id, createdUsers));
  await close();
});

describe("draft worker with a real queue", () => {
  it("completes a draft, and the queue record holds the two ids and nothing else", async () => {
    const lines: string[] = [];
    const gateway = stubGateway();
    const { worker, service } = startWorker({ getGateway: () => gateway, lines });
    await worker.start();
    const { owner, jobId } = await seed();

    const requested = await service.requestDraft(owner, jobId, "cv_tailoring");
    if (!requested.ok) throw new Error("request failed");
    const row = await until(
      () => draftOf(requested.draft.id),
      (r) => r.status === "completed",
    );
    expect(row).toMatchObject({ status: "completed", provider: "ollama", attempts: 1 });

    const stored = await until(
      () => queueRows(requested.draft.id),
      (rows) => rows.some((r) => r.state === "completed"),
    );
    expect(stored).toHaveLength(1);
    expect(stored[0].data).toEqual({ draftId: requested.draft.id, userId: owner.id });
    expect(Object.keys(stored[0].data as object).sort()).toEqual(["draftId", "userId"]);
    const everything = JSON.stringify([stored, lines]);
    for (const value of Object.values(CANARY)) expect(everything).not.toContain(value);
    expect(everything).not.toContain("payments service");
    expect(everything).not.toContain("Acme");
  });

  it("retries after a transient model failure and then completes", async () => {
    const lines: string[] = [];
    const gateway = stubGateway(1);
    const { worker, service } = startWorker({ getGateway: () => gateway, lines });
    await worker.start();
    const { owner, jobId } = await seed();
    const requested = await service.requestDraft(owner, jobId, "cover_letter");
    if (!requested.ok) throw new Error("request failed");

    const row = await until(
      () => draftOf(requested.draft.id),
      (r) => r.status === "completed",
    );
    expect(row).toMatchObject({ status: "completed", attempts: 2, failureCode: null });
    expect(gateway.generateStructured).toHaveBeenCalledTimes(2);
    const stored = await until(
      () => queueRows(requested.draft.id),
      (rows) => rows.some((r) => r.state === "completed"),
    );
    expect(stored[0]).toMatchObject({ state: "completed", retry_count: 1 });
  });

  it("fails with local_only_required, reads no candidate data, and does not retry", async () => {
    const lines: string[] = [];
    const reads: string[] = [];
    const { worker, service } = startWorker({
      getGateway: () => {
        throw new LocalModelRequiredError("not_loopback");
      },
      lines,
      sourceSpy: (name) => reads.push(name),
    });
    await worker.start();
    const { owner, jobId } = await seed();
    reads.length = 0; // the service reads the job header and checks the profile when requesting
    const requested = await service.requestDraft(owner, jobId, "cv_tailoring");
    if (!requested.ok) throw new Error("request failed");
    const requestReads = reads.length;

    const row = await until(
      () => draftOf(requested.draft.id),
      (r) => r.status === "failed",
    );
    expect(row).toMatchObject({
      status: "failed",
      failureCode: "local_only_required",
      attempts: 1,
      content: null,
    });
    // Nothing further was read by the worker.
    expect(reads.length).toBe(requestReads);
    const stored = await until(
      () => queueRows(requested.draft.id),
      (rows) => rows.some((r) => r.state === "completed"),
    );
    expect(stored[0]).toMatchObject({ state: "completed", retry_count: 0 });
  });
});
