import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/log";
import { CANARY, makeSource } from "../draft-fixtures.testkit";
import { DRAFT_DAILY_LIMIT } from "../domain/draft-state";
import { buildModelInput, hashModelInput } from "../domain/model-input";
import { createMemoryDraftRepository } from "../memory-repository.testkit";
import { createDraftService } from "./draft-service";
import type { DraftSources, ModelAvailability } from "./ports";

const JOB = "11111111-1111-4111-8111-111111111111";
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
const alice = { id: "user-alice" };
const bob = { id: "user-bob" };

function setup(
  options: {
    model?: ModelAvailability;
    sources?: Partial<DraftSources>;
    enqueue?: () => Promise<void>;
    dailyLimit?: number;
  } = {},
) {
  const { repository, rows } = createMemoryDraftRepository();
  const source = makeSource();
  const sources: DraftSources = {
    jobHeader: vi.fn(async (userId: string) => (userId === alice.id ? source.job : null)),
    requirements: vi.fn(async (userId: string) =>
      userId === alice.id ? { analysisId: ANALYSIS, requirements: source.requirements } : null,
    ),
    profile: vi.fn(async () => source.profile),
    ...options.sources,
  };
  const sent: object[] = [];
  const queue = {
    enqueue: vi.fn(async (payload: object) => {
      if (options.enqueue) await options.enqueue();
      sent.push(payload);
    }),
  };
  const lines: string[] = [];
  const service = createDraftService({
    repository,
    sources,
    queue,
    modelCheck: () => options.model ?? { ok: true },
    dailyLimit: options.dailyLimit,
    logger: createLogger((_l, line) => lines.push(line)),
  });
  return { service, repository, rows, sources, queue, sent, lines, source };
}

describe("requesting a draft", () => {
  it("creates a pending run and queues the ids only", async () => {
    const ctx = setup();
    const result = await ctx.service.requestDraft(alice, JOB, "cover_letter");
    expect(result).toMatchObject({
      ok: true,
      created: true,
      draft: { kind: "cover_letter", status: "pending", jobId: JOB },
    });
    expect(ctx.sent).toHaveLength(1);
    expect(Object.keys(ctx.sent[0]).sort()).toEqual(["draftId", "userId"]);
    expect(ctx.sent[0]).toEqual({
      draftId: (result as { draft: { id: string } }).draft.id,
      userId: alice.id,
    });
  });

  it("puts no profile, job or draft text in the queue message, the result or the logs", async () => {
    const ctx = setup();
    Object.assign(ctx.source.profile, { summary: CANARY.name });
    ctx.source.profile.skills[0].evidence = CANARY.description;
    const result = await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    const everything = JSON.stringify([ctx.sent, result, ctx.lines]);
    for (const value of Object.values(CANARY)) expect(everything).not.toContain(value);
    expect(everything).not.toContain("Acme");
    expect(result).not.toHaveProperty("draft.userId");
    expect(result).not.toHaveProperty("draft.inputHash");
  });

  it("is a plain not-found for a missing, malformed or foreign job and for an unknown kind", async () => {
    const ctx = setup();
    for (const [user, job, kind] of [
      [bob, JOB, "cv_tailoring"],
      [alice, "not-a-uuid", "cv_tailoring"],
      [alice, "00000000-0000-4000-8000-000000000000", "cv_tailoring"],
      [alice, JOB, "resume"],
      [alice, JOB, undefined],
    ] as const) {
      const jobHeader = vi.mocked(ctx.sources.jobHeader);
      if (job === "00000000-0000-4000-8000-000000000000") jobHeader.mockResolvedValueOnce(null);
      expect(await ctx.service.requestDraft(user, job, kind)).toEqual({
        ok: false,
        reason: "not_found",
      });
    }
    expect(ctx.sent).toEqual([]);
    expect(ctx.rows.size).toBe(0);
  });

  it("refuses before reading the profile when no local model is configured", async () => {
    const ctx = setup({ model: { ok: false, problem: "not_loopback" } });
    expect(await ctx.service.requestDraft(alice, JOB, "cv_tailoring")).toEqual({
      ok: false,
      reason: "local_model_required",
    });
    expect(ctx.sources.profile).not.toHaveBeenCalled();
    expect(ctx.sources.requirements).not.toHaveBeenCalled();
    expect(ctx.rows.size).toBe(0);
    expect(ctx.sent).toEqual([]);
  });

  it("needs a completed analysis and a profile with something in it", async () => {
    const noAnalysis = setup({ sources: { requirements: vi.fn(async () => null) } });
    expect(await noAnalysis.service.requestDraft(alice, JOB, "cv_tailoring")).toEqual({
      ok: false,
      reason: "needs_analysis",
    });
    const emptyProfile = setup({
      sources: {
        profile: vi.fn(async () => ({
          headline: null,
          summary: null,
          yearsOfExperience: null,
          languages: [],
          skills: [],
        })),
      },
    });
    expect(await emptyProfile.service.requestDraft(alice, JOB, "cv_tailoring")).toEqual({
      ok: false,
      reason: "insufficient_profile",
    });
    expect(emptyProfile.rows.size).toBe(0);
  });

  it("returns the active run instead of starting a second one for the same kind", async () => {
    const ctx = setup();
    const first = await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    const second = await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    expect(second).toMatchObject({ ok: true, created: false });
    expect(ctx.sent).toHaveLength(1);
    expect((second as { draft: { id: string } }).draft.id).toBe(
      (first as { draft: { id: string } }).draft.id,
    );
    // The other kind is independent.
    expect(await ctx.service.requestDraft(alice, JOB, "cover_letter")).toMatchObject({
      ok: true,
      created: true,
    });
  });

  it("enforces the daily limit", async () => {
    const ctx = setup({ dailyLimit: 1 });
    await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    expect(await ctx.service.requestDraft(alice, JOB, "cover_letter")).toEqual({
      ok: false,
      reason: "quota_exceeded",
      limit: 1,
    });
    expect(DRAFT_DAILY_LIMIT).toBeGreaterThan(1);
  });

  it("ends the run at once when the queue is unreachable", async () => {
    const ctx = setup({
      enqueue: async () => {
        throw new Error(`connection string with ${CANARY.email}`);
      },
    });
    expect(await ctx.service.requestDraft(alice, JOB, "cv_tailoring")).toEqual({
      ok: false,
      reason: "enqueue_failed",
    });
    expect([...ctx.rows.values()][0]).toMatchObject({
      status: "failed",
      failureCode: "enqueue_failed",
    });
    expect(ctx.lines.join("")).not.toContain(CANARY.email);
  });
});

describe("viewing drafts: freshness", () => {
  async function completed(ctx: ReturnType<typeof setup>, hash?: string) {
    const requested = await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    const id = (requested as { draft: { id: string } }).draft.id;
    await ctx.repository.claim(alice.id, id, { reclaimBefore: new Date(0) });
    await ctx.repository.complete(alice.id, id, {
      sourceAnalysisId: ANALYSIS,
      inputHash: hash ?? hashModelInput(buildModelInput(ctx.source)),
      promptVersion: "draft-cv-tailoring.v1",
      provider: "ollama",
      model: "qwen-test",
      content: {
        schemaVersion: 1,
        kind: "cv_tailoring",
        summary: { text: "Backend engineer.", cites: ["headline"] },
        skills: ["TypeScript"],
        bullets: [],
      },
      droppedUnsupported: 0,
    });
    return id;
  }

  it("is up to date while nothing the draft was written from has changed", async () => {
    const ctx = setup();
    await completed(ctx);
    const view = await ctx.service.getView(alice, JOB);
    expect(view?.kinds.cv_tailoring.current).toMatchObject({
      status: "completed",
      outdated: false,
    });
    expect(view?.kinds.cv_tailoring.current?.text).toContain("Professional summary");
  });

  it("is out of date after a profile skill, the profile text, the job or its requirements change", async () => {
    const mutations: Array<(s: ReturnType<typeof makeSource>) => void> = [
      (s) =>
        s.profile.skills.push({
          name: "Go",
          key: "go",
          level: null,
          yearsOfExperience: null,
          evidence: null,
        }),
      (s) => (s.profile.skills[0].evidence = "Rewritten evidence."),
      (s) => (s.profile.summary = "A new summary."),
      (s) => (s.profile.yearsOfExperience = 9),
      (s) => (s.job.title = "Principal Engineer"),
      (s) => s.requirements.requiredSkills.pop(),
    ];
    for (const mutate of mutations) {
      const ctx = setup();
      await completed(ctx);
      mutate(ctx.source);
      const view = await ctx.service.getView(alice, JOB);
      expect(view?.kinds.cv_tailoring.current?.outdated).toBe(true);
    }
  });

  it("stays fresh when only fields the model never sees change", async () => {
    const ctx = setup();
    await completed(ctx);
    Object.assign(ctx.source.profile, { location: "Elsewhere", workModes: ["onsite"] });
    Object.assign(ctx.source.job, { description: "Rewritten.", sourceUrl: "https://x.example" });
    const view = await ctx.service.getView(alice, JOB);
    expect(view?.kinds.cv_tailoring.current?.outdated).toBe(false);
  });

  it("marks a draft out of date when the job lost its analysis", async () => {
    const ctx = setup();
    await completed(ctx);
    vi.mocked(ctx.sources.requirements).mockResolvedValue(null);
    const view = await ctx.service.getView(alice, JOB);
    expect(view?.hasAnalysis).toBe(false);
    expect(view?.kinds.cv_tailoring.current?.outdated).toBe(true);
  });

  it("shows the newest draft while a newer run is in progress", async () => {
    const ctx = setup();
    await completed(ctx);
    await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    const view = await ctx.service.getView(alice, JOB);
    expect(view?.kinds.cv_tailoring.latest?.status).toBe("pending");
    expect(view?.kinds.cv_tailoring.current?.status).toBe("completed");
  });

  it("is invisible to another user", async () => {
    const ctx = setup();
    await completed(ctx);
    expect(await ctx.service.getView(bob, JOB)).toBeNull();
    expect(await ctx.service.getView(alice, "not-a-uuid")).toBeNull();
  });

  it("refuses to show stored content that no longer matches the schema", async () => {
    const ctx = setup();
    const id = await completed(ctx);
    (ctx.rows.get(id)!.content as { kind: string }).kind = "something_else";
    const view = await ctx.service.getView(alice, JOB);
    expect(view?.kinds.cv_tailoring.current).toMatchObject({
      status: "failed",
      failureCode: "invalid_output",
      content: null,
      text: null,
    });
  });
});

describe("editing a draft", () => {
  async function completedId(ctx: ReturnType<typeof setup>) {
    const requested = await ctx.service.requestDraft(alice, JOB, "cover_letter");
    const id = (requested as { draft: { id: string } }).draft.id;
    await ctx.repository.claim(alice.id, id, { reclaimBefore: new Date(0) });
    await ctx.repository.complete(alice.id, id, {
      sourceAnalysisId: ANALYSIS,
      inputHash: "a".repeat(64),
      promptVersion: "draft-cover-letter.v1",
      provider: "ollama",
      model: "qwen-test",
      content: {
        schemaVersion: 1,
        kind: "cover_letter",
        greeting: "Dear Hiring Team,",
        paragraphs: [{ text: "Hello.", cites: ["headline"] }],
        closing: "Sincerely,\n[Your name]",
      },
      droppedUnsupported: 0,
    });
    return id;
  }

  it("saves a cleaned edit, keeps the generated text, and can reset it", async () => {
    const ctx = setup();
    const id = await completedId(ctx);
    const saved = await ctx.service.saveEdit(alice, id, "  My version\r\nof the letter  ");
    expect(saved).toMatchObject({ ok: true, draft: { editedText: "My version\nof the letter" } });
    expect((saved as { draft: { text: string } }).draft.text).toContain("Dear Hiring Team,");

    const reset = await ctx.service.resetEdit(alice, id);
    expect(reset).toMatchObject({ ok: true, draft: { editedText: null } });
  });

  it("rejects empty, over-long and control-character text with a message", async () => {
    const ctx = setup();
    const id = await completedId(ctx);
    for (const text of ["", "   ", "x".repeat(12_001), "a\u0000b", 42, undefined]) {
      expect(await ctx.service.saveEdit(alice, id, text)).toMatchObject({
        ok: false,
        reason: "invalid",
      });
    }
    expect(ctx.rows.get(id)!.editedText).toBeNull();
  });

  it("answers another user, a malformed id and an unfinished draft with not found", async () => {
    const ctx = setup();
    const id = await completedId(ctx);
    expect(await ctx.service.saveEdit(bob, id, "mine now")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await ctx.service.saveEdit(bob, id, "")).toEqual({ ok: false, reason: "not_found" });
    expect(await ctx.service.saveEdit(alice, "nope", "text")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await ctx.service.resetEdit(bob, id)).toEqual({ ok: false, reason: "not_found" });
    expect(ctx.rows.get(id)!.editedText).toBeNull();

    const pendingRequest = await ctx.service.requestDraft(alice, JOB, "cv_tailoring");
    const pendingId = (pendingRequest as { draft: { id: string } }).draft.id;
    expect(await ctx.service.saveEdit(alice, pendingId, "too early")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
