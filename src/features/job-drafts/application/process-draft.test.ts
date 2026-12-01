import { describe, expect, it, vi } from "vitest";
import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway, AiResult } from "@/lib/ai/types";
import { createLogger } from "@/lib/log";
import { CANARY, findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import { buildModelInput, hashModelInput } from "../domain/model-input";
import {
  DRAFT_MAX_ATTEMPTS,
  DRAFT_MAX_CALLS_PER_ATTEMPT,
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_RETRY_TEMPERATURE,
  DRAFT_TEMPERATURE,
} from "../domain/processing-policy";
import { CORRECTIONS, PROMPT_VERSIONS } from "../domain/prompt";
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
      promptVersion: PROMPT_VERSIONS.cv_tailoring,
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
  it("a rate limit (only Gemini reports one; drafts never use it) is stored as provider_unavailable", async () => {
    // The job_draft failure codes do not change until ADR 0012 is accepted.
    const ctx = setup({ replies: [failure("rate_limited")] });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "retry",
      code: "provider_unavailable",
    });
  });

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

  it("ends an ungroundable answer as unsupported_content after one correction, with no queue retry", async () => {
    const ctx = setup({
      replies: [
        ok({
          schemaVersion: 1,
          paragraphs: [
            { text: "Kubernetes architect with 20 years.", cites: ["headline"] },
            { text: "I led the platform team.", cites: ["headline"] },
          ],
        }),
      ],
    });
    const payload = await pending(ctx, "cover_letter");
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "unsupported_content",
    });
    expect(ctx.requests).toHaveLength(2);
    expect(ctx.rows.get(payload.draftId)).toMatchObject({ status: "failed", content: null });
  });

  it("hands a malformed answer back to the queue without a correction call", async () => {
    const ctx = setup({ replies: [failure("invalid_output")] });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "retry", code: "invalid_output" });
    expect(ctx.requests).toHaveLength(1);
  });

  it("samples on a queue retry, since the same prompt at temperature 0 repeats the answer", async () => {
    const ctx = setup({ replies: [failure("timeout"), ok(goodCv)] });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "retry", code: "timeout" });
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
    expect(ctx.requests.map((r) => [r.temperature, r.maxOutputTokens])).toEqual([
      [DRAFT_TEMPERATURE, DRAFT_MAX_OUTPUT_TOKENS],
      [DRAFT_RETRY_TEMPERATURE, DRAFT_MAX_OUTPUT_TOKENS],
    ]);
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

  it("stores the candidate's own summary when the model's claims leadership, and says so", async () => {
    const ctx = setup({
      replies: [
        ok({
          ...goodCv,
          summary: { text: "Backend engineer who led a team of engineers.", cites: ["headline"] },
        }),
      ],
    });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
    const row = ctx.rows.get(payload.draftId)!;
    expect(row.promptVersion).toBe(`${PROMPT_VERSIONS.cv_tailoring}+own-summary`);
    expect(row.promptVersion!.length).toBeLessThanOrEqual(50);
    expect(row.content).toMatchObject({
      summary: { text: ctx.source.profile.summary, cites: ["summary"] },
    });
    expect(JSON.stringify(row.content)).not.toMatch(/led a team/i);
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
    expect(await ctx.processor.process(payload)).toEqual({
      kind: "failed",
      code: "unsupported_content",
    });
    expect(ctx.rows.get(payload.draftId)!.content).toBeNull();
  });
});

describe("draft processor: the one correction call", () => {
  const leadingSummary = {
    ...goodCv,
    summary: { text: "Backend engineer who led a team of engineers.", cites: ["headline"] },
  };
  const badBullet = { text: "Led a team of engineers.", cites: ["evidence:1"] };
  // Every bullet removed although the profile has evidence: worth one correction call.
  const noGoodBullets = { ...goodCv, bullets: [badBullet] };

  it("asks once more with fixed guidance and the same input, and stores the corrected draft", async () => {
    const ctx = setup({ replies: [ok(noGoodBullets), ok(goodCv)] });
    const payload = await pending(ctx);
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });

    expect(ctx.requests).toHaveLength(2);
    const [draft, correction] = ctx.requests;
    // The same allowlisted input; the rejected text is never sent back.
    expect(correction.user).toBe(draft.user);
    expect(correction.system).toContain(draft.system);
    expect(correction.system).toContain(CORRECTIONS.unsupported_claim);
    expect(correction.system).not.toMatch(/led a team/i);
    expect(ctx.rows.get(payload.draftId)).toMatchObject({
      status: "completed",
      promptVersion: `${PROMPT_VERSIONS.cv_tailoring}+correction`,
    });
  });

  it("makes no correction call when nothing was dropped", async () => {
    const ctx = setup({ replies: [ok(goodCv)] });
    await ctx.processor.process(await pending(ctx));
    expect(ctx.requests).toHaveLength(1);
    expect(ctx.rows.values().next().value!.promptVersion).toBe(PROMPT_VERSIONS.cv_tailoring);
  });

  it("makes no correction call when the CV kept bullets or only fell back to the own summary", async () => {
    const withBadBullet = { ...goodCv, bullets: [...goodCv.bullets, badBullet] };
    for (const answer of [withBadBullet, leadingSummary]) {
      const ctx = setup({ replies: [ok(answer)] });
      const payload = await pending(ctx);
      expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
      expect(ctx.requests).toHaveLength(1);
    }
  });

  it("asks for a second paragraph when grounding leaves a letter only one", async () => {
    const one = {
      schemaVersion: 1,
      paragraphs: [
        goodCover.paragraphs[0],
        { text: "I won an award for engineering excellence.", cites: ["headline"] },
      ],
    };
    const ctx = setup({ replies: [ok(one), ok(goodCover)] });
    const payload = await pending(ctx, "cover_letter");
    expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
    expect(ctx.requests[1].system).toContain(CORRECTIONS.too_few_paragraphs);
    const content = ctx.rows.get(payload.draftId)!.content as { paragraphs: unknown[] };
    expect(content.paragraphs).toHaveLength(goodCover.paragraphs.length);
  });

  it("keeps the first answer when the correction is worse or fails", async () => {
    for (const second of [failure("timeout"), ok({ ...leadingSummary, bullets: [badBullet] })]) {
      const ctx = setup({ replies: [ok(noGoodBullets), second] });
      const payload = await pending(ctx);
      expect(await ctx.processor.process(payload)).toEqual({ kind: "completed" });
      expect(ctx.rows.get(payload.draftId)).toMatchObject({
        promptVersion: PROMPT_VERSIONS.cv_tailoring,
        droppedUnsupported: 1,
      });
    }
  });

  it("returns a transient fault of the correction to the queue when nothing usable exists yet", async () => {
    const unsupported = {
      schemaVersion: 1,
      paragraphs: [
        { text: "I led a team of forty engineers.", cites: ["headline"] },
        { text: "I mentored every new hire.", cites: ["headline"] },
      ],
    };
    const ctx = setup({ replies: [ok(unsupported), failure("timeout")] });
    const payload = await pending(ctx, "cover_letter");
    expect(await ctx.processor.process(payload)).toEqual({ kind: "retry", code: "timeout" });
    expect(ctx.rows.get(payload.draftId)).toMatchObject({ status: "pending", content: null });
  });

  it("never makes more than two model calls in one attempt", async () => {
    const ctx = setup({ replies: [ok(noGoodBullets)] });
    await ctx.processor.process(await pending(ctx));
    expect(ctx.requests.length).toBeLessThanOrEqual(DRAFT_MAX_CALLS_PER_ATTEMPT);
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
              "promptVersion",
              "durationMs",
              "droppedUnsupported",
            ].includes(k),
          ),
        ).toBe(true);
      }
    }
  });
});
