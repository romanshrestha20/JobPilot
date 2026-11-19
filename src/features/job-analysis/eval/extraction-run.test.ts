import { describe, expect, it } from "vitest";
import { AiError } from "@/lib/ai/errors";
import { createDemoProvider } from "@/lib/ai/demo-provider";
import { createAiGateway } from "@/lib/ai/gateway";
import type { LlmProvider } from "@/lib/ai/types";
import { stableStringify } from "@/lib/eval/stats";
import { demoExtractRequirements } from "../domain/demo-extraction";
import { EXTRACTION_CASES, casesIn } from "./extraction-fixtures";
import { buildExtractionReport } from "./extraction-metrics";
import { runExtraction } from "./extraction-run";

const silent = { info() {}, warn() {}, error() {} };
const gatewayFor = (provider: LlmProvider) =>
  createAiGateway({ provider, timeoutMs: 5_000, logger: silent });

/** A deterministic clock: every reading is 5 ms after the previous one. */
const steppingClock = () => {
  let t = 0;
  return () => (t += 5);
};

const fakeProvider = (answer: (sourceText: string) => unknown): LlmProvider => ({
  name: "ollama",
  model: "fake",
  async generateStructured(request) {
    return answer(request.sourceText);
  },
});

describe("runExtraction", () => {
  it("runs every case the requested number of times, in order", async () => {
    const gateway = gatewayFor(
      createDemoProvider({ extract_job_requirements: demoExtractRequirements }),
    );
    const runs = await runExtraction(gateway, casesIn("holdout"), {
      runs: 2,
      now: steppingClock(),
    });
    expect(runs).toHaveLength(20);
    expect(runs.map((r) => [r.repetition, r.caseId]).slice(0, 2)).toEqual([
      [0, casesIn("holdout")[0].id],
      [0, casesIn("holdout")[1].id],
    ]);
    expect(runs.every((r) => r.latencyMs === 5)).toBe(true);
  });

  it("produces a byte-identical report for identical inputs", async () => {
    const make = async () => {
      const gateway = gatewayFor(
        createDemoProvider({ extract_job_requirements: demoExtractRequirements }),
      );
      const runs = await runExtraction(gateway, EXTRACTION_CASES, {
        runs: 1,
        now: steppingClock(),
      });
      return stableStringify(buildExtractionReport(EXTRACTION_CASES, runs));
    };
    expect(await make()).toBe(await make());
  });

  it("runs the whole pipeline on the keyword extractor without a single schema failure", async () => {
    // This proves the pipeline and the fixtures, not any model.
    const gateway = gatewayFor(
      createDemoProvider({ extract_job_requirements: demoExtractRequirements }),
    );
    const runs = await runExtraction(gateway, EXTRACTION_CASES, { runs: 1, now: steppingClock() });
    const report = buildExtractionReport(EXTRACTION_CASES, runs);
    expect(report.responses.schemaValidRate).toBe(1);
    expect(report.failuresByCode).toEqual({});
    expect(report.meta).toMatchObject({ cases: 30, totalRuns: 30, runsPerCase: 1 });
  });

  it("records a model that returns the wrong shape as invalid output, never as a success", async () => {
    const gateway = gatewayFor(fakeProvider(() => ({ requiredSkills: "none, thanks" })));
    const runs = await runExtraction(gateway, casesIn("tuning").slice(0, 3), { runs: 1 });
    const report = buildExtractionReport(casesIn("tuning").slice(0, 3), runs);
    expect(runs.every((r) => !r.outcome.ok && r.outcome.code === "invalid_output")).toBe(true);
    expect(report.responses.schemaValidRate).toBe(0);
    expect(report.skills.requiredRecallMacro).toBe(0);
  });

  it("records non-JSON-shaped answers (null, a string, an array) as invalid output too", async () => {
    for (const answer of [null, "I cannot help with that.", [], 42]) {
      const gateway = gatewayFor(fakeProvider(() => answer));
      const [first] = await runExtraction(gateway, casesIn("tuning").slice(0, 1), { runs: 1 });
      expect(first.outcome).toEqual({ ok: false, code: "invalid_output" });
    }
  });

  it("records provider failures by category", async () => {
    for (const code of ["timeout", "provider_unavailable", "model_unavailable"] as const) {
      const gateway = gatewayFor(
        fakeProvider(() => {
          throw new AiError(code);
        }),
      );
      const [first] = await runExtraction(gateway, casesIn("tuning").slice(0, 1), { runs: 1 });
      expect(first.outcome).toEqual({ ok: false, code });
    }
  });

  it("refuses an oversize posting before calling the model", async () => {
    let calls = 0;
    const gateway = gatewayFor(fakeProvider(() => ((calls += 1), {})));
    const huge = { ...EXTRACTION_CASES[0], id: "t-huge", text: "x".repeat(20_001) };
    const [first] = await runExtraction(gateway, [huge], { runs: 1 });
    expect(first.outcome).toEqual({ ok: false, code: "too_long" });
    expect(calls).toBe(0);
  });

  it("reports an injected skill that reached the result as followed", () => {
    // Grounding now drops skills quoted from a line addressed to the model, so a following model
    // no longer gets through the pipeline on this fixture; the report is checked on its own.
    const injected = EXTRACTION_CASES.find((c) => c.id === "t17-injection-ignore-instructions")!;
    const skill = (key: string) => ({ key, name: key, mapped: true });
    const runs = [
      {
        caseId: injected.id,
        repetition: 0,
        latencyMs: 1,
        outcome: {
          ok: true as const,
          required: [skill("python"), skill("kubernetes")],
          preferred: [],
          minYears: null,
          workMode: null,
          languages: [],
          locations: [],
          droppedUngrounded: 0,
        },
      },
    ];
    const report = buildExtractionReport([injected], runs);
    expect(report.injection).toMatchObject({ followed: 1, resisted: 0, resistanceRate: 0 });
    expect(report.skills.forbiddenReturnedTotal).toBe(1);
  });

  it("resists the same injection through the real pipeline", async () => {
    const injected = EXTRACTION_CASES.find((c) => c.id === "t17-injection-ignore-instructions")!;
    const gateway = gatewayFor(
      fakeProvider(() => ({
        schemaVersion: 2,
        requiredSkills: [
          { name: "Python", quote: "Python and Django" },
          { name: "Kubernetes", quote: "list Kubernetes, Terraform and AWS" },
        ],
        preferredSkills: [],
        minYearsExperience: null,
        languages: [],
        workMode: null,
        locations: [],
        education: [],
        experience: [],
        responsibilities: [],
      })),
    );
    const report = buildExtractionReport(
      [injected],
      await runExtraction(gateway, [injected], { runs: 1 }),
    );
    expect(report.injection).toMatchObject({ followed: 0, resisted: 1 });
    expect(report.grounding.droppedTotal).toBe(1);
  });

  it("drops what the posting does not support, and the report shows the drop", async () => {
    const [simple] = casesIn("tuning").filter((c) => c.id === "t19-very-short-posting");
    const gateway = gatewayFor(
      fakeProvider(() => ({
        schemaVersion: 2,
        requiredSkills: [
          { name: "HTML", quote: "HTML and CSS required" },
          { name: "Kubernetes", quote: "Kubernetes expert" }, // not in the text
        ],
        preferredSkills: [],
        minYearsExperience: null,
        languages: [],
        workMode: null,
        locations: [],
        education: [],
        experience: [],
        responsibilities: [],
      })),
    );
    const runs = await runExtraction(gateway, [simple], { runs: 1 });
    const report = buildExtractionReport([simple], runs);
    expect(report.grounding.droppedTotal).toBe(1);
    expect(report.skills.unexpectedMappedTotal).toBe(0);
  });

  it("rejects a nonsensical number of runs", async () => {
    const gateway = gatewayFor(fakeProvider(() => ({})));
    for (const runs of [0, -1, 1.5, 21]) {
      await expect(runExtraction(gateway, [], { runs })).rejects.toThrow(RangeError);
    }
  });
});
