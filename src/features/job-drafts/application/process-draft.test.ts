import { describe, expect, it, vi } from "vitest";
import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway, AiResult } from "@/lib/ai/types";
import { createLogger } from "@/lib/log";
import { CANARY, findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import { buildModelInput, hashModelInput } from "../domain/model-input";
import { DRAFT_MAX_ATTEMPTS } from "../domain/processing-policy";
import { createMemoryDraftRepository } from "../memory-repository.testkit";
import type { DraftSources } from "./ports";
import { createDraftProcessor } from "./process-draft";

const JOB = "11111111-1111-4111-8111-111111111111";
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
const alice = "user-alice";
const bob = "user-bob";

type Reply = AiResult<unknown>;
const ok = (data: unknown, provider = "ollama", model: string | null = "qwen-test"): Reply =>
  ({ ok: true, data, meta: { provider, model, latencyMs: 7 } }) as Reply;
const failure = (code: string): Reply =>
  ({ ok: false, code, meta: { provider: "ollama", model: "qwen-test", latencyMs: 1 } }) as Reply;

function setup(options: { replies?: Reply[]; sources?: Partial<DraftSources> } = {}) {
  const replies = [...(options.replies ?? [ok(goodCv)])];
  const requests: Parameters<AiGateway["generateStructured"]>[0][] = [];
  const gateway: AiGateway = {
    generateStructured: vi.fn(async (request) => {
      requests.push(request);
      return (replies.length > 1 ? replies.shift()! : replies[0]) as never;
    }),
  };
  const { repository, rows } = createMemoryDraftRepository();
  const source = makeSource();
  const sources: DraftSources = {
    jobHeader: vi.fn(async (userId: string) => (userId === alice ? source.job : null)),
    requirements: vi.fn(async (userId: string) =>
      userId === alice ? { analysisId: ANALYSIS, requirements: source.requirements } : null,
    ),
    profile: vi.fn(async () => source.profile),
    ...options.sources,
  };
  const lines: string[] = [];
  const logger = createLogger((_level, line) => lines.push(line));
  const getGateway = vi.fn(() => gateway);
  const processor = createDraftProcessor({
    repository,
    sources,
    getGateway,
    findSkillKeys,
    llmTimeoutMs: 60_000,
    logger,
  });
  return { processor, repository, rows, sources, gateway, getGateway, requests, lines, source };
}

async function pending(
  ctx: ReturnType<typeof setup>,
  kind: "cv_tailoring" | "cover_letter" = "cv_tailoring",
  userId = alice,
) {
  const outcome = await ctx.repository.createPendingForUser(userId, JOB, {
    kind: kind,
    dailyLimit: 100,
  });
  if (outcome.kind !== "created") throw new Error("setup");
  return { draftId: outcome.record.id, userId };
}

describe("draft processor: success", () => {
  it("writes a CV draft from the allowlisted input and stores its provenance", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });

    const row = ctx.rows.get(payload.draftId)!;
    expect(row).toMatchObject({
      status: "completed",
      provider: "ollama",
      model: "qwen-test",
      promptVersion: "draft-cv-tailoring.v2",
      sourceAnalysisId: ANALYSIS,
      droppedUnsupported: 0,
    });
    expect(row.inputHash).toBe(hashModelInput(buildModelInput(ctx.source)));
    expect(row.content).toMatchObject({ kind: "cv_tailoring" });

    expect(ctx.requests).toHaveLength(1);
    const request = ctx.requests[0];
    expect(request.task).toBe("draft_cv_tailoring");
    expect(request.sourceText).toBe("");
    expect(JSON.parse(request.user)).toEqual(buildModelInput(ctx.source));
  });

  it("writes a cover letter signed [Your name], greeting the company by name", async () => {
    const ctx = setup({ replies: [ok(goodCover)] });
    const payload = await pending(ctx, "cover_letter");
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
    expect(ctx.requests[0].task).toBe("draft_cover_letter");
    const content = ctx.rows.get(payload.draftId)!.content as {
      greeting: string;
      closing: string;
    };
    expect(content.greeting).toBe("Dear Hiring Team at Acme Oy,");
    expect(content.closing).toContain("[Your name]");
  });

  it("removes unsupported items and records how many", async () => {
    const ctx = setup({
      replies: [
        ok({
          ...goodCv,
          bullets: [...goodCv.bullets, { text: "Led 40 engineers.", cites: ["evidence:1"] }],
        }),
      ],
    });
    const payload = await pending(ctx);
    await ctx.processor.process(payload);
    expect(ctx.rows.get(payload.draftId)!.droppedUnsupported).toBe(1);
  });
});

describe("draft processor: local-only comes first", () => {
  it("fails closed without reading any job, requirement or profile data", async () => {
    const ctx = setup();
    ctx.getGateway.mockImplementation(() => {
      throw new LocalModelRequiredError("not_loopback");
    });
    const payload = await pending(ctx);

    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "local_only_required",
    });
    expect(ctx.sources.jobHeader).not.toHaveBeenCalled();
    expect(ctx.sources.requirements).not.toHaveBeenCalled();
    expect(ctx.sources.profile).not.toHaveBeenCalled();
    expect(ctx.gateway.generateStructured).not.toHaveBeenCalled();
    expect(ctx.rows.get(payload.draftId)).toMatchObject({
      status: "failed",
      failureCode: "local_only_required",
      content: null,
    });
  });

  it("does not hide an unexpected error as a configuration problem", async () => {
    const ctx = setup();
    ctx.getGateway.mockImplementation(() => {
      throw new TypeError("boom");
    });
    await expect(ctx.processor.process(await pending(ctx))).rejects.toThrow(TypeError);
  });

  it("refuses an answer that did not come from Ollama, and stores nothing", async () => {
    for (const reply of [ok(goodCv, "demo", null), ok(goodCv, "ollama", null)]) {
      const ctx = setup({ replies: [reply] });
      const payload = await pending(ctx);
      expect(await ctx.processor.process(payload)).toEqual({
        kind: "failed",
        code: "local_only_required",
      });
      expect(ctx.rows.get(payload.draftId)!.content).toBeNull();
    }
  });
});

describe("draft processor: the queue message and ownership", () => {
  it("drops a payload with anything beyond the two ids", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    for (const bad of [
      { ...payload, profile: { headline: CANARY.name } },
      { ...payload, location: CANARY.location },
      { draftId: payload.draftId },
      { draftId: "not-a-uuid", userId: alice },
      null,
      "text",
    ]) {
      expect(await ctx.processor.process(bad)).toEqual({
        kind: "skipped",
        reason: "invalid_payload",
      });
    }
    expect(ctx.getGateway).not.toHaveBeenCalled();
    expect(ctx.rows.get(payload.draftId)!.status).toBe("pending");
  });

  it("does nothing for another user's draft id", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    expect(await ctx.processor.process({ draftId: payload.draftId, userId: bob })).toEqual({
      kind: "skipped",
      reason: "not_found",
    });
    expect(ctx.sources.profile).not.toHaveBeenCalled();
    expect(ctx.rows.get(payload.draftId)!.status).toBe("pending");
  });

  it("reads everything as the run's owner", async () => {
    const ctx = setup();
    await ctx.processor.process(await pending(ctx));
    expect(ctx.sources.jobHeader).toHaveBeenCalledWith(alice, JOB);
    expect(ctx.sources.requirements).toHaveBeenCalledWith(alice, JOB);
    expect(ctx.sources.profile).toHaveBeenCalledWith(alice);
  });
});

describe("draft processor: what the profile and job allow", () => {
  it("fails with job_missing when the job is gone", async () => {
    const ctx = setup({ sources: { jobHeader: vi.fn(async () => null) } });
    expect(await ctx.processor.process(await pending(ctx))).toEqual({
      kind: "failed",
      code: "job_missing",
    });
    expect(ctx.gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("fails with needs_analysis when no analysis is complete", async () => {
    const ctx = setup({ sources: { requirements: vi.fn(async () => null) } });
    expect(await ctx.processor.process(await pending(ctx))).toEqual({
      kind: "failed",
      code: "needs_analysis",
    });
  });

  it("fails with insufficient_profile and calls no model when the profile is empty", async () => {
    const ctx = setup({
      sources: {
        profile: vi.fn(async () => ({
          headline: null,
          summary: null,
          yearsOfExperience: null,
          languages: ["English"],
          skills: [],
        })),
      },
    });
    expect(await ctx.processor.process(await pending(ctx))).toEqual({
      kind: "failed",
      code: "insufficient_profile",
    });
    expect(ctx.gateway.generateStructured).not.toHaveBeenCalled();
  });
});

describe("draft processor: failures, retries and duplicates", () => {
  it("hands a retryable failure back to the queue while attempts remain, then fails the run", async () => {
    const ctx = setup({ replies: [failure("provider_unavailable")] });
    const payload = await pending(ctx);
    for (let attempt = 1; attempt < DRAFT_MAX_ATTEMPTS; attempt++) {
      expect(await ctx.processor.process(payload)).toEqual({
        kind: "retry",
        code: "provider_unavailable",
      });
      expect(ctx.rows.get(payload.draftId)!.status).toBe("pending");
    }
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "provider_unavailable",
    });
    expect(ctx.rows.get(payload.draftId)).toMatchObject({
      status: "failed",
      attempts: DRAFT_MAX_ATTEMPTS,
    });
  });

  it("does not retry a failure a new attempt cannot fix", async () => {
    const ctx = setup({ replies: [failure("too_long")] });
    expect(await ctx.processor.process(await pending(ctx))).toEqual({
      kind: "failed",
      code: "too_long",
    });
    expect(ctx.gateway.generateStructured).toHaveBeenCalledTimes(1);
  });

  it("treats an ungroundable answer as invalid output: retried, then failed, never stored", async () => {
    const ctx = setup({
      replies: [
        ok({
          schemaVersion: 1,
          summary: { text: "Kubernetes architect with 20 years.", cites: ["headline"] },
          bullets: [],
        }),
      ],
    });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "retry", code: "invalid_output" });
    await ctx.processor.process(payload);
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "invalid_output",
    });
    expect(ctx.rows.get(payload.draftId)!.content).toBeNull();
  });

  it("ignores a second delivery of a finished run", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    await ctx.processor.process(payload);
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "skipped",
      reason: "not_claimable",
    });
    expect(ctx.gateway.generateStructured).toHaveBeenCalledTimes(1);
  });

  it("runs the model once when the same delivery arrives twice at the same moment", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    const outcomes = await Promise.all([
      ctx.processor.process(payload),
      ctx.processor.process(payload),
    ]);
    expect(outcomes.filter((o) => o.kind === "completed")).toHaveLength(1);
    expect(outcomes.filter((o) => o.kind === "skipped")).toHaveLength(1);
    expect(ctx.gateway.generateStructured).toHaveBeenCalledTimes(1);
  });

  it("stops without calling the model when redelivered past the attempt limit", async () => {
    const ctx = setup();
    const payload = await pending(ctx);
    ctx.rows.get(payload.draftId)!.attempts = DRAFT_MAX_ATTEMPTS;
    ctx.rows.get(payload.draftId)!.status = "pending";
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "retries_exhausted",
    });
    expect(ctx.getGateway).not.toHaveBeenCalled();
  });
});

describe("draft processor: unsupported claims never reach a stored draft", () => {
  it("drops a leadership and an achievement bullet but keeps the supported one", async () => {
    const ctx = setup({
      replies: [
        ok({
          ...goodCv,
          bullets: [
            goodCv.bullets[0],
            { text: "Led a team of engineers.", cites: ["evidence:1"] },
            { text: "Increased revenue by 30%.", cites: ["evidence:1"] },
          ],
        }),
      ],
    });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
    const row = ctx.rows.get(payload.draftId)!;
    expect(row.droppedUnsupported).toBe(2);
    expect(JSON.stringify(row.content)).not.toMatch(/led a team|revenue|30%/i);
  });

  it("fails a CV whose summary claims leadership, and stores nothing", async () => {
    const ctx = setup({
      replies: [
        ok({
          ...goodCv,
          summary: { text: "Backend engineer who led a team of engineers.", cites: ["headline"] },
        }),
      ],
    });
    const payload = await pending(ctx);
    await ctx.processor.process(payload);
    await ctx.processor.process(payload);
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "invalid_output",
    });
    expect(ctx.rows.get(payload.draftId)!.content).toBeNull();
  });

  it("fails a cover letter made only of qualifications the profile does not state", async () => {
    const ctx = setup({
      replies: [
        ok({
          schemaVersion: 1,
          paragraphs: [
            { text: "I hold a Master's degree and led a team.", cites: ["headline", "years"] },
            { text: "I won an award for engineering excellence.", cites: ["headline"] },
          ],
        }),
      ],
    });
    const payload = await pending(ctx, "cover_letter");
    expect(await ctx.processor.process(payload)).toEqual({ kind: "retry", code: "invalid_output" });
    expect(ctx.rows.get(payload.draftId)!.content).toBeNull();
  });
});

describe("draft processor: nothing sensitive is logged", () => {
  it("writes ids, codes and counts only, for success, failure and retry", async () => {
    const source = makeSource();
    Object.assign(source.profile, { summary: `Summary with ${CANARY.name}` });
    const cases = [
      setup({ replies: [ok(goodCv)] }),
      setup({ replies: [failure("timeout")] }),
      setup({ sources: { profile: vi.fn(async () => source.profile) } }),
    ];
    for (const ctx of cases) {
      await ctx.processor.process(await pending(ctx));
      const output = ctx.lines.join("\n");
      expect(output).not.toContain(CANARY.name);
      expect(output).not.toContain("Built REST APIs");
      expect(output).not.toContain("Backend engineer");
      expect(output).not.toContain("payments service");
      expect(output).not.toContain("Acme");
      expect(output).not.toContain("Dear Hiring Team");
      for (const line of ctx.lines) {
        const keys = Object.keys(JSON.parse(line));
        expect(
          keys.every((k) =>
            [
              "level",
              "time",
              "event",
              "code",
              "userId",
              "jobId",
              "draftId",
              "draftKind",
              "attempt",
              "provider",
              "durationMs",
              "droppedUnsupported",
            ].includes(k),
          ),
        ).toBe(true);
      }
    }
  });
});
