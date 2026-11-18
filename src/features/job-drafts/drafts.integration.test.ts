import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The real sources, repositories, service and processor on the guarded `*_test` database. Only
// the model (a recording stub gateway) and the queue (a recording sender) are fakes.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: {} }));

const { candidateProfile, candidateSkill } = await import("@/features/candidate-profile/schema");
const { jobAnalysis } = await import("@/features/job-analysis/schema");
const { jobPosting } = await import("@/features/job-intake/schema");
const { user } = await import("@/lib/schema");
const { connectTestDatabase, createTestUser } = await import("@/test/integration-db");
const { createLogger } = await import("@/lib/log");
const { createDraftSources, findSkillKeys } = await import("./sources");
const { createDraftRepository } = await import("./repository");
const { createDraftService } = await import("./application/draft-service");
const { createDraftProcessor } = await import("./application/process-draft");
const { createDraftQueue } = await import("./application/draft-queue");
const { jobDraft } = await import("./schema");
const { CANARY, goodCover, goodCv } = await import("./draft-fixtures.testkit");
const { PROMPT_VERSIONS } = await import("./domain/prompt");

import type { AiGateway } from "@/lib/ai/types";
import type { TestDatabase } from "@/test/integration-db";

let db: TestDatabase;
let close: () => Promise<void>;
let bob: { id: string };
const createdUsers: string[] = [];

const REQUIREMENTS = {
  schemaVersion: 1,
  dictionaryVersion: "skills-v1",
  requiredSkills: [
    { key: "typescript", name: "TypeScript", mapped: true, quote: "TypeScript" },
    { key: "postgresql", name: "PostgreSQL", mapped: true, quote: "PostgreSQL" },
    { key: "kubernetes", name: "Kubernetes", mapped: true, quote: "Kubernetes" },
  ],
  preferredSkills: [{ key: "docker", name: "Docker", mapped: true, quote: "Docker" }],
  minYearsExperience: 5,
  languages: [{ language: "English", required: true }],
  workMode: "remote",
  locations: [`Job-site-${CANARY.location}`],
  droppedUngrounded: 0,
};

const sent: object[] = [];
const modelRequests: { task: string; system: string; user: string; sourceText: string }[] = [];
const logLines: string[] = [];
const logger = createLogger((_level, line) => logLines.push(line));

function fakeGateway(reply: (request: { user: string }) => unknown): AiGateway {
  return {
    generateStructured: vi.fn(async (request) => {
      modelRequests.push(request);
      return {
        ok: true,
        data: reply(request),
        meta: { provider: "ollama", model: "qwen-test", latencyMs: 4 },
      } as never;
    }),
  };
}

function build(gateway: AiGateway) {
  const repository = createDraftRepository(db);
  const sources = createDraftSources(db);
  const service = createDraftService({
    repository,
    sources,
    queue: createDraftQueue({
      send: async (_name, payload) => {
        sent.push(payload);
      },
    }),
    modelCheck: () => ({ ok: true }),
    logger,
  });
  const processor = createDraftProcessor({
    repository,
    sources,
    getGateway: () => gateway,
    findSkillKeys,
    llmTimeoutMs: 60_000,
    logger,
  });
  return { repository, sources, service, processor };
}

/** The id of the fact in a request whose text contains `needle`, as a model would cite it. */
function factId(userMessage: string, needle: string): string {
  const facts = (JSON.parse(userMessage) as { facts: { id: string; text: string }[] }).facts;
  const fact = facts.find((f) => f.text.includes(needle));
  if (!fact) throw new Error(`no fact contains ${needle}`);
  return fact.id;
}

/** A well-grounded CV answer that finds its evidence ids in the request, whatever their order. */
const cvAnswer = (request: { user: string }) => ({
  schemaVersion: 1,
  summary: {
    text: "Backend engineer with 6 years of experience building reliable APIs in TypeScript and PostgreSQL.",
    cites: [
      "headline",
      "years",
      factId(request.user, "TypeScript, level"),
      factId(request.user, "PostgreSQL, level"),
    ],
  },
  bullets: [
    {
      text: "Built REST APIs in TypeScript for a payments service.",
      cites: [factId(request.user, "payments service")],
    },
    {
      text: "Designed PostgreSQL schemas and tuned slow queries.",
      cites: [factId(request.user, "tuned slow queries")],
    },
  ],
});

/** A user with a job, a completed analysis, and a profile full of data that must not leave. */
async function seed(label: string) {
  const owner = await createTestUser(db, label);
  createdUsers.push(owner.id);
  await db
    .update(user)
    .set({ name: CANARY.name, email: `${label}-${CANARY.email}` })
    .where(eq(user.id, owner.id));
  const [job] = await db
    .insert(jobPosting)
    .values({
      userId: owner.id,
      title: "Senior Backend Engineer",
      company: "Acme Oy",
      location: CANARY.location,
      sourceUrl: `https://example.com/${CANARY.description}`,
      description: `Job text. ${CANARY.description}`,
    })
    .returning({ id: jobPosting.id });
  await db.insert(candidateProfile).values({
    userId: owner.id,
    headline: "Backend engineer",
    summary: "Backend engineer who builds reliable APIs and services.",
    location: CANARY.location,
    yearsOfExperience: 6,
    languages: ["English", "Finnish"],
    workModes: ["remote", "hybrid"],
  });
  await db.insert(candidateSkill).values([
    {
      userId: owner.id,
      skillKey: "docker",
      displayName: "Docker",
      level: "intermediate",
      yearsOfExperience: 2,
    },
    {
      userId: owner.id,
      skillKey: "typescript",
      displayName: "TypeScript",
      level: "advanced",
      yearsOfExperience: 5,
      evidence: "Built REST APIs in TypeScript for a payments service.",
    },
    {
      userId: owner.id,
      skillKey: "postgresql",
      displayName: "PostgreSQL",
      level: "intermediate",
      yearsOfExperience: 3,
      evidence: "Designed PostgreSQL schemas and tuned slow queries.",
    },
  ]);
  const [analysis] = await db
    .insert(jobAnalysis)
    .values({
      userId: owner.id,
      jobId: job.id,
      status: "completed",
      descriptionHash: "b".repeat(64),
      promptVersion: "extract-job-requirements.v1",
      provider: "ollama",
      model: "qwen",
      requirements: REQUIREMENTS,
      completedAt: new Date(),
    })
    .returning({ id: jobAnalysis.id });
  return { owner, jobId: job.id, analysisId: analysis.id };
}

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  bob = await createTestUser(db, "draft-flow-bob");
  createdUsers.push(bob.id);
});

afterAll(async () => {
  for (const id of createdUsers) await db.execute(sql`delete from "user" where id = ${id}`);
  await close();
});

describe("the sources expose only what drafts may use", () => {
  it("returns the job header, the reduced requirements and the allowlisted profile", async () => {
    const owner = await seed("draft-sources");
    const sources = createDraftSources(db);

    expect(await sources.jobHeader(owner.owner.id, owner.jobId)).toEqual({
      title: "Senior Backend Engineer",
      company: "Acme Oy",
    });

    const requirements = await sources.requirements(owner.owner.id, owner.jobId);
    expect(requirements?.analysisId).toBe(owner.analysisId);
    expect(Object.keys(requirements!.requirements).sort()).toEqual([
      "languages",
      "minYearsExperience",
      "preferredSkills",
      "requiredSkills",
      "workMode",
    ]);
    expect(requirements!.requirements.requiredSkills[0]).toEqual({
      key: "typescript",
      name: "TypeScript",
    });

    const profile = await sources.profile(owner.owner.id);
    expect(Object.keys(profile).sort()).toEqual([
      "experience",
      "headline",
      "languages",
      "projects",
      "skills",
      "summary",
      "yearsOfExperience",
    ]);
    expect(Object.keys(profile.skills[0]).sort()).toEqual([
      "evidence",
      "key",
      "level",
      "name",
      "yearsOfExperience",
    ]);
    const everything = JSON.stringify([
      profile,
      requirements,
      await sources.jobHeader(owner.owner.id, owner.jobId),
    ]);
    for (const value of Object.values(CANARY)) expect(everything).not.toContain(value);
    expect(everything).not.toContain("workModes");
  });

  it("answers null or empty for another user's job and for no analysis", async () => {
    const owner = await seed("draft-sources-foreign");
    const sources = createDraftSources(db);
    expect(await sources.jobHeader(bob.id, owner.jobId)).toBeNull();
    expect(await sources.requirements(bob.id, owner.jobId)).toBeNull();
    expect(await sources.jobHeader(owner.owner.id, "not-a-uuid")).toBeNull();
    expect((await sources.profile(bob.id)).skills).toEqual([]);
  });
});

describe("a draft from request to result", () => {
  it("sends the model only the allowlisted input, and stores a grounded, labelled draft", async () => {
    const ctx = await seed("draft-e2e");
    const gateway = fakeGateway(cvAnswer);
    const { service, processor } = build(gateway);
    modelRequests.length = 0;
    sent.length = 0;

    const requested = await service.requestDraft(ctx.owner, ctx.jobId, "cv_tailoring");
    expect(requested).toMatchObject({ ok: true, created: true });
    expect(sent).toEqual([{ draftId: expect.any(String), userId: ctx.owner.id }]);

    expect(await processor.process(sent[0])).toEqual({ kind: "completed" });

    // What the model received.
    expect(modelRequests).toHaveLength(1);
    const request = modelRequests[0];
    expect(request.sourceText).toBe("");
    const body = JSON.stringify(request);
    for (const value of Object.values(CANARY)) expect(body).not.toContain(value);
    expect(body).not.toContain('remote","hybrid'); // work modes
    expect(body).not.toContain("example.com");
    const input = JSON.parse(request.user) as { job: { title: string }; facts: { id: string }[] };
    expect(input.job.title).toBe("Senior Backend Engineer");
    expect(input.facts.map((f) => f.id)).toContain("evidence:1");

    // What was stored.
    const [row] = await db.select().from(jobDraft).where(eq(jobDraft.userId, ctx.owner.id));
    expect(row).toMatchObject({
      status: "completed",
      kind: "cv_tailoring",
      provider: "ollama",
      model: "qwen-test",
      promptVersion: PROMPT_VERSIONS.cv_tailoring,
      sourceAnalysisId: ctx.analysisId,
    });
    expect(JSON.stringify(row)).not.toContain(CANARY.location);

    const view = await service.getView(ctx.owner, ctx.jobId);
    expect(view?.kinds.cv_tailoring.current).toMatchObject({
      status: "completed",
      outdated: false,
    });
    expect(view?.kinds.cv_tailoring.current?.text).toContain("Professional summary");
    // The job's requirements first (in profile order), then the preferred skill.
    expect(view?.kinds.cv_tailoring.current?.content).toMatchObject({
      skills: ["PostgreSQL", "TypeScript", "Docker"],
    });
    expect(view?.kinds.cv_tailoring.current?.droppedUnsupported).toBe(0);
    expect(row.droppedUnsupported).toBe(0);
    expect(
      (view?.kinds.cv_tailoring.current?.content as { bullets: unknown[] }).bullets,
    ).toHaveLength(2);

    // Nothing sensitive was logged along the way.
    const logs = logLines.join("\n");
    for (const value of Object.values(CANARY)) expect(logs).not.toContain(value);
    expect(logs).not.toContain("Built REST APIs");
  });

  it("writes a cover letter greeting the company and signed [Your name]", async () => {
    const ctx = await seed("draft-letter");
    const { service, processor } = build(fakeGateway(() => goodCover));
    sent.length = 0;
    await service.requestDraft(ctx.owner, ctx.jobId, "cover_letter");
    await processor.process(sent[0]);
    const view = await service.getView(ctx.owner, ctx.jobId);
    const text = view?.kinds.cover_letter.current?.text ?? "";
    expect(text.startsWith("Dear Hiring Team at Acme Oy,")).toBe(true);
    expect(text.endsWith("[Your name]")).toBe(true);
    expect(text).not.toContain(CANARY.name);
  });

  it("keeps the previous draft when a regeneration ends with nothing supported", async () => {
    // A cover letter: a CV whose profile has a summary always keeps the candidate's own summary.
    const ctx = await seed("draft-regenerate");
    sent.length = 0;
    const first = build(fakeGateway(() => goodCover));
    await first.service.requestDraft(ctx.owner, ctx.jobId, "cover_letter");
    expect(await first.processor.process(sent[0])).toEqual({ kind: "completed" });

    // The second run: every answer, the correction included, claims what the profile does not.
    modelRequests.length = 0;
    const unsupported = {
      schemaVersion: 1,
      paragraphs: [
        { text: "I am an engineering director who led a team of forty.", cites: ["headline"] },
        { text: "I won three industry awards for my leadership.", cites: ["headline"] },
      ],
    };
    const second = build(fakeGateway(() => unsupported));
    await second.service.requestDraft(ctx.owner, ctx.jobId, "cover_letter");
    expect(await second.processor.process(sent[1])).toEqual({
      kind: "failed",
      code: "unsupported_content",
    });
    expect(modelRequests).toHaveLength(2); // the draft and one correction, no queue retry

    // The database accepted the new failure code, and stored nothing for the failed run.
    const rows = await db.select().from(jobDraft).where(eq(jobDraft.userId, ctx.owner.id));
    const failed = rows.find((row) => row.status === "failed")!;
    expect(failed).toMatchObject({ failureCode: "unsupported_content", content: null });

    const view = await first.service.getView(ctx.owner, ctx.jobId);
    expect(view?.kinds.cover_letter.latest).toMatchObject({
      status: "failed",
      failureCode: "unsupported_content",
      canRetry: true,
    });
    expect(view?.kinds.cover_letter.current).toMatchObject({ status: "completed" });
    expect(view?.kinds.cover_letter.current?.text).toContain("tuned slow queries");
    expect(logLines.join("\n")).not.toContain("engineering director");
  });
});

describe("freshness against real data", () => {
  async function finished(label: string) {
    const ctx = await seed(label);
    const { service, processor } = build(fakeGateway(() => goodCv));
    sent.length = 0;
    await service.requestDraft(ctx.owner, ctx.jobId, "cv_tailoring");
    await processor.process(sent[0]);
    return { ...ctx, service };
  }
  const outdated = async (ctx: Awaited<ReturnType<typeof finished>>) =>
    (await ctx.service.getView(ctx.owner, ctx.jobId))?.kinds.cv_tailoring.current?.outdated;

  it("goes out of date when a skill or its evidence changes, or a skill is added or removed", async () => {
    const ctx = await finished("draft-fresh-skill");
    expect(await outdated(ctx)).toBe(false);

    await db
      .update(candidateSkill)
      .set({ evidence: "Rewrote the evidence." })
      .where(eq(candidateSkill.userId, ctx.owner.id));
    expect(await outdated(ctx)).toBe(true);

    const other = await finished("draft-fresh-add");
    await db.insert(candidateSkill).values({
      userId: other.owner.id,
      skillKey: "go",
      displayName: "Go",
    });
    expect(await outdated(other)).toBe(true);

    const removed = await finished("draft-fresh-remove");
    await db
      .delete(candidateSkill)
      .where(
        sql`${candidateSkill.userId} = ${removed.owner.id} and ${candidateSkill.skillKey} = 'docker'`,
      );
    expect(await outdated(removed)).toBe(true);
  });

  it("goes out of date when the headline, summary, years, languages, title or company change", async () => {
    const edits: Array<(ctx: Awaited<ReturnType<typeof finished>>) => Promise<unknown>> = [
      (c) =>
        db
          .update(candidateProfile)
          .set({ headline: "Platform engineer" })
          .where(eq(candidateProfile.userId, c.owner.id)),
      (c) =>
        db
          .update(candidateProfile)
          .set({ summary: "Another summary." })
          .where(eq(candidateProfile.userId, c.owner.id)),
      (c) =>
        db
          .update(candidateProfile)
          .set({ yearsOfExperience: 9 })
          .where(eq(candidateProfile.userId, c.owner.id)),
      (c) =>
        db
          .update(candidateProfile)
          .set({ languages: ["English"] })
          .where(eq(candidateProfile.userId, c.owner.id)),
      (c) =>
        db
          .update(jobPosting)
          .set({ title: "Principal Engineer" })
          .where(eq(jobPosting.id, c.jobId)),
      (c) => db.update(jobPosting).set({ company: "Other Oy" }).where(eq(jobPosting.id, c.jobId)),
    ];
    for (const [index, edit] of edits.entries()) {
      const ctx = await finished(`draft-fresh-field-${index}`);
      await edit(ctx);
      expect(await outdated(ctx), `edit ${index}`).toBe(true);
    }
  });

  it("goes out of date when a newer analysis has different requirements, and not when it has the same", async () => {
    const same = await finished("draft-fresh-same-analysis");
    await db.insert(jobAnalysis).values({
      userId: same.owner.id,
      jobId: same.jobId,
      status: "completed",
      descriptionHash: "c".repeat(64),
      promptVersion: "extract-job-requirements.v1",
      provider: "ollama",
      model: "qwen",
      requirements: REQUIREMENTS,
      completedAt: new Date(Date.now() + 1000),
    });
    expect(await outdated(same)).toBe(false); // identical requirements: still fresh

    const changed = await finished("draft-fresh-new-analysis");
    await db.insert(jobAnalysis).values({
      userId: changed.owner.id,
      jobId: changed.jobId,
      status: "completed",
      descriptionHash: "d".repeat(64),
      promptVersion: "extract-job-requirements.v1",
      provider: "ollama",
      model: "qwen",
      requirements: { ...REQUIREMENTS, requiredSkills: REQUIREMENTS.requiredSkills.slice(0, 1) },
      completedAt: new Date(Date.now() + 1000),
    });
    expect(await outdated(changed)).toBe(true);
  });

  it("stays fresh when only fields the model never sees change", async () => {
    const ctx = await finished("draft-fresh-irrelevant");
    await db
      .update(candidateProfile)
      .set({ location: "Somewhere else", workModes: ["onsite"] })
      .where(eq(candidateProfile.userId, ctx.owner.id));
    await db
      .update(jobPosting)
      .set({ description: "A completely rewritten description.", location: "Moved" })
      .where(eq(jobPosting.id, ctx.jobId));
    await db.update(user).set({ name: "Renamed" }).where(eq(user.id, ctx.owner.id));
    expect(await outdated(ctx)).toBe(false);
  });
});

describe("cross-user access", () => {
  it("lets no one else request, view, edit or process another user's drafts", async () => {
    const ctx = await seed("draft-cross");
    const { service, processor } = build(fakeGateway(() => goodCv));
    sent.length = 0;
    const requested = await service.requestDraft(ctx.owner, ctx.jobId, "cv_tailoring");
    const draftId = (requested as { draft: { id: string } }).draft.id;
    modelRequests.length = 0;

    expect(await service.requestDraft(bob, ctx.jobId, "cv_tailoring")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await service.getView(bob, ctx.jobId)).toBeNull();
    // A forged queue message naming the owner's draft with another user's id does nothing.
    expect(await processor.process({ draftId, userId: bob.id })).toEqual({
      kind: "skipped",
      reason: "not_found",
    });
    expect(modelRequests).toEqual([]);

    await processor.process(sent[0]);
    expect(await service.saveEdit(bob, draftId, "stolen")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(
      (await db.select().from(jobDraft).where(eq(jobDraft.id, draftId)))[0].editedText,
    ).toBeNull();
    expect(await service.saveEdit(ctx.owner, draftId, "my edit")).toMatchObject({ ok: true });
  });
});

describe("failure paths with real data", () => {
  it("fails with local_only_required and reads no profile data when the endpoint is not local", async () => {
    const ctx = await seed("draft-local-only");
    const { LocalModelRequiredError } = await import("@/lib/ai/local-gateway");
    const repository = createDraftRepository(db);
    const realSources = createDraftSources(db);
    const reads = { header: 0, requirements: 0, profile: 0 };
    const processor = createDraftProcessor({
      repository,
      sources: {
        jobHeader: async (...args) => (reads.header++, realSources.jobHeader(...args)),
        requirements: async (...args) => (reads.requirements++, realSources.requirements(...args)),
        profile: async (...args) => (reads.profile++, realSources.profile(...args)),
      },
      getGateway: () => {
        throw new LocalModelRequiredError("not_loopback");
      },
      findSkillKeys,
      llmTimeoutMs: 60_000,
      logger,
    });
    const created = await repository.createPendingForUser(ctx.owner.id, ctx.jobId, {
      kind: "cv_tailoring",
      dailyLimit: 100,
    });
    if (created.kind !== "created") throw new Error("setup");

    expect(await processor.process({ draftId: created.record.id, userId: ctx.owner.id })).toEqual({
      kind: "failed",
      code: "local_only_required",
    });
    expect(reads).toEqual({ header: 0, requirements: 0, profile: 0 });
  });

  it("fails with needs_analysis when the job has no completed analysis", async () => {
    const ctx = await seed("draft-no-analysis");
    await db.delete(jobAnalysis).where(eq(jobAnalysis.jobId, ctx.jobId));
    const gateway = fakeGateway(() => goodCv);
    const { service } = build(gateway);
    expect(await service.requestDraft(ctx.owner, ctx.jobId, "cv_tailoring")).toEqual({
      ok: false,
      reason: "needs_analysis",
    });
  });

  it("refuses a request when the profile is empty, and stores nothing", async () => {
    const empty = await createTestUser(db, "draft-empty");
    createdUsers.push(empty.id);
    const [job] = await db
      .insert(jobPosting)
      .values({ userId: empty.id, title: "Engineer", company: "Acme", description: "x" })
      .returning({ id: jobPosting.id });
    await db.insert(jobAnalysis).values({
      userId: empty.id,
      jobId: job.id,
      status: "completed",
      descriptionHash: "e".repeat(64),
      promptVersion: "extract-job-requirements.v1",
      provider: "ollama",
      model: "qwen",
      requirements: REQUIREMENTS,
      completedAt: new Date(),
    });
    const { service } = build(fakeGateway(() => goodCv));
    expect(await service.requestDraft(empty, job.id, "cv_tailoring")).toEqual({
      ok: false,
      reason: "insufficient_profile",
    });
    expect(await db.select().from(jobDraft).where(eq(jobDraft.userId, empty.id))).toEqual([]);
  });

  it("deletes drafts together with the job", async () => {
    const ctx = await seed("draft-delete-job");
    const { service } = build(fakeGateway(() => goodCv));
    await service.requestDraft(ctx.owner, ctx.jobId, "cv_tailoring");
    await db.delete(jobPosting).where(eq(jobPosting.id, ctx.jobId));
    expect(await db.select().from(jobDraft).where(eq(jobDraft.jobId, ctx.jobId))).toEqual([]);
  });
});
