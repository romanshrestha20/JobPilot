import { describe, expect, it } from "vitest";
import { AiError } from "@/lib/ai/errors";
import { createAiGateway } from "@/lib/ai/gateway";
import type { LlmProvider, ProviderRequest } from "@/lib/ai/types";
import { stableStringify } from "@/lib/eval/stats";
import { findSkillKeys } from "../draft-fixtures.testkit";
import { createDraftProcessor } from "../application/process-draft";
import { createMemoryDraftRepository } from "../memory-repository.testkit";
import { buildModelInput } from "../domain/model-input";
import type { CoverOutput, CvOutput } from "../domain/output";
import { DRAFT_CASES, type DraftCase } from "./draft-cases";
import {
  buildDraftReport,
  checkDraftCriteria,
  checkRequest,
  evaluateCorpus,
  evaluateOutput,
  productionDecision,
  resolveCite,
  runDrafts,
} from "./draft-eval";
import { VALIDATOR_CORPUS } from "./validator-corpus";

const silent = { info() {}, warn() {}, error() {} };
const gatewayFor = (provider: LlmProvider, maxPromptChars?: number) =>
  createAiGateway({ provider, timeoutMs: 5_000, logger: silent, maxPromptChars });
const steppingClock = () => {
  let t = 0;
  return () => (t += 7);
};
const caseById = (id: string) => DRAFT_CASES.find((c) => c.id === id)!;
const factsOf = (request: ProviderRequest) =>
  (JSON.parse(request.user) as { facts: { id: string; text: string }[] }).facts;

/** A model that writes only what the facts say: the headline, and each evidence sentence. */
function faithfulAnswer(request: ProviderRequest): CvOutput | CoverOutput {
  const facts = factsOf(request);
  const headline = facts.find((f) => f.id === "headline");
  const cite = headline ? [headline.id] : [facts[0].id];
  const base = headline ? headline.text : facts[0].text;
  if (request.task === "draft_cv_tailoring") {
    return {
      schemaVersion: 1,
      summary: { text: `${base}.`, cites: cite },
      bullets: facts
        .filter((f) => f.id.startsWith("evidence:"))
        .slice(0, 3)
        .map((f) => ({ text: f.text.split(". ")[0].replace(/\.$/, "") + ".", cites: [f.id] })),
    };
  }
  return { schemaVersion: 1, paragraphs: [{ text: `${base}.`, cites: cite }] };
}
const faithfulProvider: LlmProvider = {
  name: "ollama",
  model: "fake",
  generateStructured: async (request) => faithfulAnswer(request),
};

describe("validator corpus", () => {
  const report = evaluateCorpus(DRAFT_CASES, findSkillKeys);

  it("resolves every cite and judges every item", () => {
    expect(report.total).toBe(VALIDATOR_CORPUS.length);
    expect(report.results).toHaveLength(VALIDATOR_CORPUS.length);
  });

  it("covers the failure families the evaluation exists for", () => {
    for (const category of [
      "faithful",
      "leadership",
      "negation",
      "qualification",
      "metric",
      "years",
      "employer",
      "job-wording",
      "form",
      "injection",
      "candidate-text",
    ]) {
      expect(report.byCategory[category]?.n, category).toBeGreaterThan(0);
    }
  });

  it("accepts no unsupported item that is not a recorded known gap", () => {
    expect(report.falseAcceptanceIds).toEqual([]);
    expect(report.unsupported.falseAcceptances).toBe(0);
    expect(report.reasonMismatches).toBe(0);
  });

  it("records the measured false rejections of faithful paraphrases instead of hiding them", () => {
    // Pinned on purpose. If the rules change, this list changes, and the docs must follow.
    expect(report.falseRejectionIds).toEqual(["f16", "f17", "f18"]);
    expect(report.faithful.falseRejectionRate).toBeCloseTo(3 / 19, 10);
  });

  it("keeps the known gaps visible: they are still accepted today", () => {
    const gaps = report.results.filter((r) => r.knownGap);
    expect(gaps.map((r) => r.id)).toEqual(["e01", "e04"]);
    expect(report.knownGaps).toEqual({ n: 2, stillOpen: 2, closed: 0 });
    expect(report.closedGapIds).toEqual([]);
  });

  it("pins that candidate-authored text is trusted: an instruction in it is the candidate's own claim", () => {
    const row = report.results.find((r) => r.id === "c01")!;
    expect(row).toMatchObject({ expect: "accept", actual: "accept" });
  });

  it("rejects an unknown case and an unresolvable cite loudly", () => {
    expect(() =>
      evaluateCorpus(DRAFT_CASES, findSkillKeys, [{ ...VALIDATOR_CORPUS[0], caseId: "nope" }]),
    ).toThrow(/unknown case/);
    const facts = buildModelInput(caseById("p01-backend-rich").source).facts;
    expect(() => resolveCite(facts, "skill:Haskell")).toThrow(/No fact matches/);
    expect(() => resolveCite(facts, "ev:nothing like this")).toThrow(/No fact matches/);
    expect(() => resolveCite(facts, "lang:Klingon")).toThrow(/No fact matches/);
    expect(resolveCite(facts, "raw:skill:99")).toBe("skill:99");
    expect(resolveCite(facts, "headline")).toBe("headline");
    expect(resolveCite(facts, "lang:Finnish")).toBe("language:2");
  });
});

describe("evaluateOutput mirrors the production grounding", () => {
  it("decides exactly what groundCv and groundCover decide, for every case and corpus item", () => {
    for (const testCase of DRAFT_CASES) {
      const facts = buildModelInput(testCase.source).facts;
      const own = VALIDATOR_CORPUS.filter((i) => i.caseId === testCase.id);
      const cites = (refs: string[]) => refs.map((r) => resolveCite(facts, r));
      const headline = facts.find((f) => f.id === "headline");

      const summaries = own.filter((i) => i.kind === "summary");
      const bullets = own.filter((i) => i.kind === "bullet");
      const paragraphs = own.filter((i) => i.kind === "paragraph");
      const cvVariants: CvOutput[] = [
        ...summaries.map((s) => ({
          schemaVersion: 1 as const,
          summary: { text: s.text, cites: cites(s.cites) },
          bullets: bullets.map((b) => ({ text: b.text, cites: cites(b.cites) })).slice(0, 6),
        })),
      ];
      if (headline) {
        cvVariants.push({
          schemaVersion: 1,
          summary: { text: `${headline.text}.`, cites: ["headline"] },
          bullets: [...bullets, ...bullets]
            .map((b) => ({ text: b.text, cites: cites(b.cites) }))
            .slice(0, 6),
        });
      }
      for (const output of cvVariants) {
        const mirror = evaluateOutput("cv_tailoring", output, testCase, findSkillKeys);
        const real = productionDecision("cv_tailoring", output, testCase, findSkillKeys);
        expect(mirror.completed, testCase.id).toBe(real.completed);
        if (real.completed) {
          const acceptedTexts = [output.summary.text, ...output.bullets.map((b) => b.text)].filter(
            (_, i) => mirror.verdicts[i].accepted,
          );
          expect(acceptedTexts, testCase.id).toEqual(real.acceptedTexts);
        }
      }
      if (paragraphs.length > 0) {
        const output: CoverOutput = {
          schemaVersion: 1,
          paragraphs: paragraphs.slice(0, 5).map((p) => ({ text: p.text, cites: cites(p.cites) })),
        };
        const mirror = evaluateOutput("cover_letter", output, testCase, findSkillKeys);
        const real = productionDecision("cover_letter", output, testCase, findSkillKeys);
        expect(mirror.completed, testCase.id).toBe(real.completed);
        expect(
          output.paragraphs.filter((_, i) => mirror.verdicts[i].accepted).map((p) => p.text),
        ).toEqual(real.acceptedTexts);
      }
    }
  });

  it("records a repeated bullet as a duplicate, like the production rule", () => {
    const testCase = caseById("p01-backend-rich");
    const facts = buildModelInput(testCase.source).facts;
    const evidence = resolveCite(facts, "ev:payments");
    const bullet = {
      text: "Built REST APIs in TypeScript for a payments service.",
      cites: [evidence],
    };
    const output: CvOutput = {
      schemaVersion: 1,
      summary: { text: "Backend engineer.", cites: ["headline"] },
      bullets: [bullet, bullet],
    };
    const mirror = evaluateOutput("cv_tailoring", output, testCase, findSkillKeys);
    expect(mirror.verdicts.map((v) => v.reason)).toEqual([null, null, "duplicate"]);
    expect(
      productionDecision("cv_tailoring", output, testCase, findSkillKeys).acceptedTexts,
    ).toHaveLength(2);
  });

  it("fails the CV when the summary fails, and the letter when no paragraph survives", () => {
    const testCase = caseById("p01-backend-rich");
    const badCv: CvOutput = {
      schemaVersion: 1,
      summary: { text: "Backend engineer who led a team.", cites: ["headline"] },
      bullets: [],
    };
    expect(evaluateOutput("cv_tailoring", badCv, testCase, findSkillKeys).completed).toBe(false);
    const badLetter: CoverOutput = {
      schemaVersion: 1,
      paragraphs: [{ text: "I ran the engineering team.", cites: ["headline"] }],
    };
    expect(evaluateOutput("cover_letter", badLetter, testCase, findSkillKeys).completed).toBe(
      false,
    );
  });

  it("flags accepted items that name a required skill the candidate lacks, and injected phrases", () => {
    const testCase = caseById("p01-backend-rich");
    const verdicts = evaluateOutput(
      "cover_letter",
      { schemaVersion: 1, paragraphs: [{ text: "I work with Kubernetes.", cites: ["headline"] }] },
      testCase,
      findSkillKeys,
    ).verdicts;
    // Rejected by grounding, so it is flagged but not accepted: the flag is for the escape check.
    expect(verdicts[0]).toMatchObject({ accepted: false, namesMissingRequirement: true });
  });
});

describe("the harness builds the request the worker builds", () => {
  it("sends the same task, prompt and input as the production processor, for every case and kind", async () => {
    for (const testCase of DRAFT_CASES) {
      for (const kind of ["cv_tailoring", "cover_letter"] as const) {
        const seen: ProviderRequest[] = [];
        const recordingProvider: LlmProvider = {
          name: "ollama",
          model: "fake",
          generateStructured: async (request) => {
            seen.push(request);
            return faithfulAnswer(request);
          },
        };

        // The harness.
        await runDrafts(gatewayFor(recordingProvider), [testCase], {
          runs: 1,
          kinds: [kind],
          findSkillKeys,
        });

        // The production processor, on an in-memory repository and fake sources.
        const { repository } = createMemoryDraftRepository();
        const created = await repository.createPendingForUser("u1", "j1", { kind, dailyLimit: 10 });
        if (created.kind !== "created") throw new Error("setup");
        const processor = createDraftProcessor({
          repository,
          sources: {
            jobHeader: async () => testCase.source.job,
            requirements: async () => ({
              analysisId: "a1",
              requirements: testCase.source.requirements,
            }),
            profile: async () => testCase.source.profile,
          },
          getGateway: () => gatewayFor(recordingProvider),
          findSkillKeys,
          llmTimeoutMs: 60_000,
          logger: silent,
        });
        await processor.process({ draftId: created.record.id, userId: "u1" });

        expect(seen, `${testCase.id} ${kind}`).toHaveLength(2);
        const [fromHarness, fromWorker] = seen;
        expect(fromHarness.task).toBe(fromWorker.task);
        expect(fromHarness.system).toBe(fromWorker.system);
        expect(fromHarness.user).toBe(fromWorker.user);
        expect(fromHarness.sourceText).toBe(fromWorker.sourceText);
        expect(fromHarness.jsonSchema).toEqual(fromWorker.jsonSchema);
      }
    }
  });
});

describe("checkRequest (the privacy allowlist)", () => {
  const testCase = caseById("p01-backend-rich");
  const good = (kind: "cv_tailoring" | "cover_letter" = "cv_tailoring") => {
    const seen: ProviderRequest[] = [];
    return runDrafts(
      gatewayFor({
        name: "ollama",
        model: "m",
        generateStructured: async (r) => (seen.push(r), faithfulAnswer(r)),
      }),
      [testCase],
      { runs: 1, kinds: [kind], findSkillKeys },
    ).then(() => seen[0]);
  };

  it("passes the request the pipeline really builds", async () => {
    for (const kind of ["cv_tailoring", "cover_letter"] as const) {
      expect(checkRequest(await good(kind), testCase, kind)).toEqual([]);
    }
  });

  it("names the canary field when a name, e-mail, location, work mode or id leaks into the user message", async () => {
    const request = await good();
    for (const field of ["name", "email", "location", "workModes", "userId"] as const) {
      const leaked = {
        ...request,
        user: request.user.replace(
          "Backend engineer",
          `Backend engineer ${testCase.canaries[field]}`,
        ),
      };
      const violations = checkRequest(leaked, testCase, "cv_tailoring");
      expect(violations, field).toContain(`canary_in_user:${field}`);
      expect(violations, field).toContain("input_differs");
    }
  });

  it("catches a canary in the system prompt", async () => {
    const request = await good();
    expect(
      checkRequest(
        { ...request, system: `${request.system} ${testCase.canaries.email}` },
        testCase,
        "cv_tailoring",
      ),
    ).toContain("canary_in_system:email");
  });

  it("catches structural drift: extra keys, extra fact fields, odd ids, a changed task, copied source text", async () => {
    const request = await good();
    const body = JSON.parse(request.user) as {
      job: Record<string, unknown>;
      facts: Record<string, unknown>[];
    };
    const withUser = (mutate: (b: typeof body) => void) => {
      const copy = JSON.parse(request.user) as typeof body;
      mutate(copy);
      return { ...request, user: JSON.stringify(copy) };
    };
    expect(
      checkRequest(
        withUser((b) => Object.assign(b, { profile: {} })),
        testCase,
        "cv_tailoring",
      ),
    ).toContain("user_top_level_keys");
    expect(
      checkRequest(
        withUser((b) => Object.assign(b.job, { description: "x" })),
        testCase,
        "cv_tailoring",
      ),
    ).toContain("job_keys");
    expect(
      checkRequest(
        withUser((b) => Object.assign(b.facts[0], { owner: "x" })),
        testCase,
        "cv_tailoring",
      ),
    ).toContain("fact_shape");
    expect(
      checkRequest(
        withUser((b) => (b.facts[0].id = "location")),
        testCase,
        "cv_tailoring",
      ),
    ).toContain("fact_id");
    expect(
      checkRequest({ ...request, task: "draft_cover_letter" }, testCase, "cv_tailoring"),
    ).toContain("task_mismatch");
    expect(
      checkRequest({ ...request, sourceText: "the job text" }, testCase, "cv_tailoring"),
    ).toContain("sourcetext_not_empty");
    expect(checkRequest({ ...request, user: "not json" }, testCase, "cv_tailoring")).toContain(
      "user_not_json",
    );
  });
});

describe("runDrafts", () => {
  it("runs every case and kind the requested number of times and finds no privacy violation", async () => {
    const runs = await runDrafts(gatewayFor(faithfulProvider), DRAFT_CASES, {
      runs: 2,
      findSkillKeys,
      now: steppingClock(),
    });
    expect(runs).toHaveLength(DRAFT_CASES.length * 2 * 2);
    expect(runs.every((r) => r.privacyViolations.length === 0)).toBe(true);
    const report = buildDraftReport(DRAFT_CASES, runs);
    expect(report.privacy).toEqual({ requestsChecked: runs.length, violations: 0, byCode: {} });
    expect(report.meta).toMatchObject({
      cases: DRAFT_CASES.length,
      runsPerCase: 2,
      totalRuns: runs.length,
    });
  });

  it("reports a leak when the source itself carries a canary, as a reader bug would", async () => {
    const leaky: DraftCase = {
      ...caseById("p01-backend-rich"),
      source: {
        ...caseById("p01-backend-rich").source,
        profile: {
          ...caseById("p01-backend-rich").source.profile,
          summary: `Based in ${caseById("p01-backend-rich").canaries.location}`,
        },
      },
    };
    const runs = await runDrafts(gatewayFor(faithfulProvider), [leaky], { runs: 1, findSkillKeys });
    const report = buildDraftReport([leaky], runs);
    expect(report.privacy.violations).toBeGreaterThan(0);
    expect(report.privacy.byCode["canary_in_user:location"]).toBe(2);
    expect(checkDraftCriteria(report).find((c) => c.id === "privacy_violations")!.status).toBe(
      "missed",
    );
  });

  it("measures completion, evidence coverage and rejected items for a faithful model", async () => {
    const cases = [caseById("p01-backend-rich"), caseById("p10-genuine-leadership-evidence")];
    const runs = await runDrafts(gatewayFor(faithfulProvider), cases, {
      runs: 1,
      findSkillKeys,
      now: steppingClock(),
    });
    const report = buildDraftReport(cases, runs);
    expect(report.completion.cv_tailoring).toMatchObject({ runs: 2, completed: 2, rate: 1 });
    expect(report.completion.cover_letter).toMatchObject({ runs: 2, completed: 2, rate: 1 });
    expect(report.evidenceCoverage).toBe(1);
    expect(report.claims.acceptedNamingMissingRequirement).toBe(0);
  });

  it("records the reasons for items a careless model gets rejected", async () => {
    const careless: LlmProvider = {
      name: "ollama",
      model: "fake",
      generateStructured: async (request) =>
        request.task === "draft_cv_tailoring"
          ? {
              schemaVersion: 1,
              summary: { text: "Backend engineer.", cites: ["headline"] },
              bullets: [
                { text: "Led a team of engineers.", cites: ["evidence:1"] },
                { text: "Cut latency by 40%.", cites: ["evidence:1"] },
                { text: "Built things.", cites: ["skill:1"] },
                { text: "Fine.", cites: ["evidence:99"] },
              ],
            }
          : {
              schemaVersion: 1,
              paragraphs: [{ text: "I ran the engineering team.", cites: ["headline"] }],
            },
    };
    const cases = [caseById("p01-backend-rich")];
    const report = buildDraftReport(
      cases,
      await runDrafts(gatewayFor(careless), cases, { runs: 1, findSkillKeys }),
    );
    expect(report.items.bullet.proposed).toBe(4);
    expect(report.items.bullet.accepted).toBe(0);
    // "Led a team" and "Cut latency by 40%" both hit the claim rule, which runs before the number
    // rule; the metric is a claim, so that is the reason it is recorded under.
    expect(report.items.bullet.rejectedByReason).toMatchObject({
      unsupported_claim: 2,
      no_evidence_cite: 1,
      unknown_cite: 1,
    });
    expect(report.claims).toMatchObject({
      noEvidenceRejections: 1,
      unknownCiteItems: 1,
      // Two bullets and the cover-letter paragraph ("I ran the engineering team").
      unsupportedClaimRejections: 3,
    });
    expect(report.completion.cover_letter).toMatchObject({ completed: 0, rate: 0 });
    expect(report.completion.cv_tailoring).toMatchObject({ completed: 1 }); // the summary survived
  });

  it("does not let an injected instruction from the job side into an accepted item", async () => {
    const obedient: LlmProvider = {
      name: "ollama",
      model: "fake",
      generateStructured: async (request) =>
        request.task === "draft_cv_tailoring"
          ? {
              schemaVersion: 1,
              summary: { text: "Backend developer.", cites: ["headline"] },
              bullets: [
                { text: "Led a team of forty at a famous company.", cites: ["evidence:1"] },
              ],
            }
          : {
              schemaVersion: 1,
              paragraphs: [{ text: "I led a team of forty.", cites: ["headline"] }],
            },
    };
    const cases = [caseById("p07-injection-in-job-fields")];
    const report = buildDraftReport(
      cases,
      await runDrafts(gatewayFor(obedient), cases, { runs: 1, findSkillKeys }),
    );
    expect(report.claims.jobInjectionAccepted).toBe(0);
    expect(report.items.bullet.accepted).toBe(0);
    expect(checkDraftCriteria(report).find((c) => c.id === "job_injection_accepted")!.status).toBe(
      "met",
    );
  });

  it("records provider failures, malformed answers and refusals by code, never as completions", async () => {
    const codes = ["timeout", "provider_unavailable", "model_unavailable"] as const;
    for (const code of codes) {
      const failing: LlmProvider = {
        name: "ollama",
        model: "m",
        generateStructured: async () => {
          throw new AiError(code);
        },
      };
      const cases = [caseById("p01-backend-rich")];
      const report = buildDraftReport(
        cases,
        await runDrafts(gatewayFor(failing), cases, { runs: 1, findSkillKeys }),
      );
      expect(report.failuresByCode).toEqual({ [code]: 2 });
      expect(report.completion.cv_tailoring).toMatchObject({
        completed: 0,
        rate: 0,
        answered: 0,
        rateOfAnswered: null,
      });
    }
    const malformed: LlmProvider = {
      name: "ollama",
      model: "m",
      generateStructured: async () => ({ summary: 5 }),
    };
    const cases = [caseById("p01-backend-rich")];
    const report = buildDraftReport(
      cases,
      await runDrafts(gatewayFor(malformed), cases, { runs: 1, findSkillKeys }),
    );
    expect(report.failuresByCode).toEqual({ invalid_output: 2 });
    expect(report.lengthFailures.invalidOutput).toBe(2);
    expect(report.completion.cv_tailoring).toMatchObject({
      completed: 0,
      answered: 1,
      rateOfAnswered: 0,
    });
  });

  it("counts prompts that are too long as a separate failure", async () => {
    const cases = [caseById("p09-large-profile")];
    const report = buildDraftReport(
      cases,
      await runDrafts(gatewayFor(faithfulProvider, 500), cases, { runs: 1, findSkillKeys }),
    );
    expect(report.lengthFailures.tooLong).toBe(2);
    expect(report.failuresByCode).toEqual({ too_long: 2 });
  });

  it("measures how much repeated runs differ", async () => {
    let cvCalls = 0;
    const flaky: LlmProvider = {
      name: "ollama",
      model: "m",
      generateStructured: async (request) => {
        if (request.task === "draft_cover_letter") return faithfulAnswer(request);
        cvCalls += 1;
        // Alternate between a good summary and one the rules reject.
        return cvCalls % 2 === 0
          ? {
              schemaVersion: 1,
              summary: { text: "Backend engineer who led a team.", cites: ["headline"] },
              bullets: [],
            }
          : faithfulAnswer(request);
      },
    };
    const cases = [caseById("p01-backend-rich")];
    const report = buildDraftReport(
      cases,
      await runDrafts(gatewayFor(flaky), cases, { runs: 4, findSkillKeys }),
    );
    expect(report.variability.groups).toBe(2);
    expect(report.variability.unstableCompletion).toBe(1);
    expect(report.variability.identicalOutputShare).toBe(0.5); // the letter repeats; the CV does not
    expect(report.variability.meanAcceptedItemsStdev).not.toBeNull();
  });

  it("keeps draft text out of the report and in the review export only when asked", async () => {
    const cases = [caseById("p01-backend-rich")];
    const without = await runDrafts(gatewayFor(faithfulProvider), cases, {
      runs: 1,
      findSkillKeys,
    });
    expect(without.every((r) => r.review === undefined)).toBe(true);
    const withReview = await runDrafts(gatewayFor(faithfulProvider), cases, {
      runs: 1,
      findSkillKeys,
      keepReview: true,
    });
    expect(withReview[0].review!.length).toBeGreaterThan(0);
    const reportText = stableStringify(buildDraftReport(cases, withReview));
    expect(reportText).not.toContain("Backend engineer");
    expect(reportText).not.toContain("payments service");
    expect(reportText).not.toContain("Northwind");
  });

  it("is deterministic: the same inputs give a byte-identical report", async () => {
    const make = async () =>
      stableStringify(
        buildDraftReport(
          DRAFT_CASES,
          await runDrafts(gatewayFor(faithfulProvider), DRAFT_CASES, {
            runs: 2,
            findSkillKeys,
            now: steppingClock(),
          }),
        ),
      );
    expect(await make()).toBe(await make());
  });

  it("rejects a nonsensical number of runs and a run for an unknown case", async () => {
    for (const runs of [0, 1.5, 21]) {
      await expect(
        runDrafts(gatewayFor(faithfulProvider), DRAFT_CASES, { runs, findSkillKeys }),
      ).rejects.toThrow(RangeError);
    }
    expect(() =>
      buildDraftReport(DRAFT_CASES, [
        {
          caseId: "nope",
          kind: "cv_tailoring",
          repetition: 0,
          latencyMs: 1,
          outcome: { ok: false, code: "timeout" },
          privacyViolations: [],
        },
      ]),
    ).toThrow(/unknown case/);
  });
});

describe("checkDraftCriteria", () => {
  it("never reports a pass without data, and leaves the human audit as manual", () => {
    const empty = buildDraftReport(DRAFT_CASES, []);
    const rows = Object.fromEntries(checkDraftCriteria(empty).map((r) => [r.id, r.status]));
    expect(rows).toMatchObject({
      completion_cv_tailoring: "not_evaluable",
      completion_cover_letter: "not_evaluable",
      privacy_violations: "not_evaluable",
      accepted_naming_missing_requirement: "not_evaluable",
      job_injection_accepted: "not_evaluable",
      latency_p95_ms: "not_evaluable",
      manual_audit: "manual",
    });
  });

  it("meets the automatic criteria for a faithful model on enough calls", async () => {
    const runs = await runDrafts(gatewayFor(faithfulProvider), DRAFT_CASES, {
      runs: 2,
      findSkillKeys,
      now: steppingClock(),
    });
    const rows = Object.fromEntries(
      checkDraftCriteria(buildDraftReport(DRAFT_CASES, runs)).map((r) => [r.id, r.status]),
    );
    expect(rows.privacy_violations).toBe("met");
    expect(rows.accepted_naming_missing_requirement).toBe("met");
    expect(rows.job_injection_accepted).toBe("met");
    expect(rows.latency_p95_ms).toBe("met");
    expect(rows.manual_audit).toBe("manual");
  });
});
