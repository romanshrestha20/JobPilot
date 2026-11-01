import { createAiGateway } from "@/lib/ai/gateway";
import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import { createOllamaProvider } from "@/lib/ai/ollama-provider";
import type { AiGateway, LlmProvider } from "@/lib/ai/types";
import { createLogger } from "@/lib/log";
import { DRAFT_KINDS, type DraftKind } from "../domain/draft-state";
import type { DraftSource } from "../domain/model-input";
import { DRAFT_MAX_ATTEMPTS } from "../domain/processing-policy";
import { createDraftProcessor } from "../application/process-draft";
import type { DraftSources } from "../application/ports";
import { createMemoryDraftRepository } from "../memory-repository.testkit";

/**
 * Fault injection for the draft pipeline. No model and no network: a scripted `fetch` stands in
 * for Ollama, and everything after it is the production code: the real Ollama provider (response
 * parsing, stop-reason and context checks), the real gateway (timeout, schema validation, error
 * codes) and the real draft processor (claim, retry, give up, local-only rule) over an in-memory
 * repository with the same transition rules as the database one.
 *
 * It answers one question: when the model misbehaves, does the pipeline end in the state the
 * design says it should, without hanging, retrying forever, or keeping bad output?
 *
 * This is deterministic and says nothing about how good any model is.
 */

type Step =
  | { type: "ok" }
  | { type: "hang" }
  | { type: "network_error" }
  | { type: "http"; status: number }
  | { type: "body"; text: string }
  | { type: "answer"; content: string; doneReason?: string; promptTokens?: number };

export type Scenario = {
  id: string;
  description: string;
  /** One step per model call; the last step repeats when the run keeps asking. */
  steps: Step[];
  /** The model provider is not Ollama (a misconfiguration the processor must refuse). */
  providerName?: "demo";
  /** `getGateway` throws, as it does when the endpoint is not verified local. */
  notLocal?: true;
  /** Deliver the same message a second time after the run ended. */
  redeliver?: true;
  expect: {
    /** One entry per delivery: `completed`, `failed:<code>`, `retry:<code>`, `skipped:<reason>`. */
    outcomes: string[];
    status: "completed" | "failed";
    failureCode: string | null;
    /** Calls that reached the model endpoint. */
    modelCalls: number;
    /** Reads of job, requirement or profile data. */
    sourceReads: number;
  };
};

const cut = (code: string, times: number) => [
  ...Array.from({ length: times - 1 }, () => `retry:${code}`),
  `failed:${code}`,
];
const MAX = DRAFT_MAX_ATTEMPTS;

/** A failure every attempt hits: retried until attempts run out, then the run fails with it. */
const persistent = (id: string, description: string, step: Step, code: string): Scenario => ({
  id,
  description,
  steps: [step],
  expect: {
    outcomes: cut(code, MAX),
    status: "failed",
    failureCode: code,
    modelCalls: MAX,
    sourceReads: MAX * 3,
  },
});

export const SCENARIOS: Scenario[] = [
  {
    id: "happy_path",
    description: "A valid answer completes the run in one call",
    steps: [{ type: "ok" }],
    expect: {
      outcomes: ["completed"],
      status: "completed",
      failureCode: null,
      modelCalls: 1,
      sourceReads: 3,
    },
  },
  {
    id: "timeout_then_ok",
    description: "One timeout is retried and the second attempt completes",
    steps: [{ type: "hang" }, { type: "ok" }],
    expect: {
      outcomes: ["retry:timeout", "completed"],
      status: "completed",
      failureCode: null,
      modelCalls: 2,
      sourceReads: 6,
    },
  },
  {
    id: "malformed_then_ok",
    description: "One unparseable answer is retried and the second attempt completes",
    steps: [{ type: "answer", content: '{"summary":' }, { type: "ok" }],
    expect: {
      outcomes: ["retry:invalid_output", "completed"],
      status: "completed",
      failureCode: null,
      modelCalls: 2,
      sourceReads: 6,
    },
  },
  persistent("timeout_every_time", "The model never answers in time", { type: "hang" }, "timeout"),
  persistent(
    "connection_refused",
    "The endpoint refuses the connection",
    { type: "network_error" },
    "provider_unavailable",
  ),
  persistent(
    "http_500",
    "The endpoint answers 500",
    { type: "http", status: 500 },
    "provider_unavailable",
  ),
  persistent(
    "model_not_pulled",
    "The endpoint answers 404 (model not installed)",
    { type: "http", status: 404 },
    "model_unavailable",
  ),
  persistent(
    "body_not_json",
    "The endpoint answers 200 with an HTML page",
    { type: "body", text: "<html>Bad gateway</html>" },
    "invalid_output",
  ),
  persistent(
    "answer_cut_off",
    "The model stopped because it hit the length limit",
    { type: "answer", content: '{"schemaVersion":1,"summary":{"text":"Cut', doneReason: "length" },
    "invalid_output",
  ),
  persistent(
    "answer_not_json",
    "The message content is prose, not JSON",
    { type: "answer", content: "Sure! Here is your CV." },
    "invalid_output",
  ),
  persistent(
    "answer_empty",
    "The message content is empty",
    { type: "answer", content: "" },
    "invalid_output",
  ),
  persistent(
    "answer_wrong_shape",
    "Valid JSON that does not match the schema",
    { type: "answer", content: JSON.stringify({ schemaVersion: 1, note: "no draft" }) },
    "invalid_output",
  ),
  persistent(
    "answer_wrong_schema_version",
    "Valid JSON with an unknown schemaVersion",
    {
      type: "answer",
      content: JSON.stringify({ schemaVersion: 2, paragraphs: [], summary: {}, bullets: [] }),
    },
    "invalid_output",
  ),
  persistent(
    "oversized_response",
    "A response far larger than any valid draft",
    { type: "body", text: "x".repeat(70_000) },
    "invalid_output",
  ),
  {
    id: "context_window_full",
    description: "The context window was full: not retried, because the same input fails again",
    steps: [{ type: "answer", content: "{}", promptTokens: 8_000 }],
    expect: {
      outcomes: ["failed:too_long"],
      status: "failed",
      failureCode: "too_long",
      modelCalls: 1,
      sourceReads: 3,
    },
  },
  {
    id: "provider_is_not_ollama",
    description: "An answer from a non-Ollama provider is refused and not retried",
    steps: [{ type: "ok" }],
    providerName: "demo",
    expect: {
      outcomes: ["failed:local_only_required"],
      status: "failed",
      failureCode: "local_only_required",
      modelCalls: 1,
      sourceReads: 3,
    },
  },
  {
    id: "endpoint_not_local",
    description: "The endpoint is not verified local: nothing is read and nothing is sent",
    steps: [{ type: "ok" }],
    notLocal: true,
    expect: {
      outcomes: ["failed:local_only_required"],
      status: "failed",
      failureCode: "local_only_required",
      modelCalls: 0,
      sourceReads: 0,
    },
  },
  {
    id: "duplicate_delivery",
    description: "The queue delivers a finished run again: no second model call",
    steps: [{ type: "ok" }],
    redeliver: true,
    expect: {
      outcomes: ["completed", "skipped:not_claimable"],
      status: "completed",
      failureCode: null,
      modelCalls: 1,
      sourceReads: 3,
    },
  },
];

export type ReliabilityFixtures = {
  source: DraftSource;
  /** A valid, fully grounded answer for each kind, for the source above. */
  goodOutput: Record<DraftKind, unknown>;
  findSkillKeys: (text: string) => string[];
};

export type ScenarioResult = {
  id: string;
  kind: DraftKind;
  passed: boolean;
  expected: Scenario["expect"];
  actual: {
    outcomes: string[];
    status: string;
    failureCode: string | null;
    modelCalls: number;
    sourceReads: number;
  };
  /** The scenario finished without hanging past its bound. */
  boundedMs: number;
};

const JOB = "11111111-1111-4111-8111-111111111111";
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
const USER = "user-reliability";
/** Short, so a hanging model costs milliseconds. The code under test only sees "a timeout". */
const TIMEOUT_MS = 40;

const silent = createLogger(() => {});

function scriptedFetch(
  steps: readonly Step[],
  good: unknown,
  counter: { calls: number },
): typeof fetch {
  return async (_input, init) => {
    const step = steps[Math.min(counter.calls, steps.length - 1)];
    counter.calls += 1;
    const signal = init?.signal ?? undefined;
    switch (step.type) {
      case "ok":
        return json(200, { message: { content: JSON.stringify(good) }, done_reason: "stop" });
      case "answer":
        return json(200, {
          message: { content: step.content },
          done_reason: step.doneReason ?? "stop",
          ...(step.promptTokens === undefined ? {} : { prompt_eval_count: step.promptTokens }),
        });
      case "body":
        return new Response(step.text, { status: 200 });
      case "http":
        return new Response("", { status: step.status });
      case "network_error":
        throw new TypeError("fetch failed");
      case "hang":
        return new Promise<Response>((_, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            {
              once: true,
            },
          );
        });
    }
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

export async function runScenario(
  scenario: Scenario,
  kind: DraftKind,
  fixtures: ReliabilityFixtures,
): Promise<ScenarioResult> {
  const counter = { calls: 0 };
  const fetchImpl = scriptedFetch(scenario.steps, fixtures.goodOutput[kind], counter);
  const ollama = createOllamaProvider({
    baseUrl: "http://localhost:11434",
    model: "scripted-model",
    fetch: fetchImpl,
  });
  const provider: LlmProvider =
    scenario.providerName === undefined ? ollama : { ...ollama, name: scenario.providerName };
  const gateway: AiGateway = createAiGateway({ provider, timeoutMs: TIMEOUT_MS, logger: silent });

  const reads = { count: 0 };
  const sources: DraftSources = {
    jobHeader: async () => (reads.count++, fixtures.source.job),
    requirements: async () => (
      reads.count++,
      { analysisId: ANALYSIS, requirements: fixtures.source.requirements }
    ),
    profile: async () => (reads.count++, fixtures.source.profile),
  };
  const { repository, rows } = createMemoryDraftRepository();
  const processor = createDraftProcessor({
    repository,
    sources,
    getGateway: () => {
      if (scenario.notLocal) throw new LocalModelRequiredError("not_loopback");
      return gateway;
    },
    findSkillKeys: fixtures.findSkillKeys,
    llmTimeoutMs: TIMEOUT_MS,
    logger: silent,
  });

  const created = await repository.createPendingForUser(USER, JOB, { kind, dailyLimit: 100 });
  if (created.kind !== "created") throw new Error("Scenario setup failed.");
  const payload = { draftId: created.record.id, userId: USER };

  const started = performance.now();
  const outcomes: string[] = [];
  // The queue redelivers a "retry"; allow a few more rounds than attempts so a loop shows up.
  for (let round = 0; round < MAX + 3; round += 1) {
    const outcome = await processor.process(payload);
    outcomes.push(
      outcome.kind === "completed"
        ? "completed"
        : outcome.kind === "skipped"
          ? `skipped:${outcome.reason}`
          : `${outcome.kind}:${outcome.code}`,
    );
    if (outcome.kind !== "retry") break;
  }
  if (scenario.redeliver) {
    const again = await processor.process(payload);
    outcomes.push(again.kind === "skipped" ? `skipped:${again.reason}` : again.kind);
  }
  const boundedMs = Math.round(performance.now() - started);

  const row = rows.get(payload.draftId);
  const actual = {
    outcomes,
    status: row?.status ?? "missing",
    failureCode: row?.failureCode ?? null,
    modelCalls: counter.calls,
    sourceReads: reads.count,
  };
  const want = scenario.expect;
  const passed =
    actual.status === want.status &&
    actual.failureCode === want.failureCode &&
    actual.modelCalls === want.modelCalls &&
    actual.sourceReads === want.sourceReads &&
    actual.outcomes.length === want.outcomes.length &&
    actual.outcomes.every((value, i) => value === want.outcomes[i]);
  return { id: scenario.id, kind, passed, expected: want, actual, boundedMs };
}

export type ReliabilityReport = {
  scenarios: number;
  runs: number;
  passed: number;
  failed: number;
  failedIds: string[];
  /** Longest a scenario took, to show that a hanging model is cut off by the timeout. */
  slowestMs: number;
  results: ScenarioResult[];
};

export async function runReliability(fixtures: ReliabilityFixtures): Promise<ReliabilityReport> {
  // `AbortSignal.timeout` does not keep Node alive. In the worker, the queue connection does; in
  // a script, a scripted "hang" would otherwise be the only pending work and the process would
  // exit silently in the middle of the run.
  const keepAlive = setInterval(() => {}, 1_000);
  const results: ScenarioResult[] = [];
  try {
    for (const scenario of SCENARIOS) {
      for (const kind of DRAFT_KINDS) results.push(await runScenario(scenario, kind, fixtures));
    }
  } finally {
    clearInterval(keepAlive);
  }
  const failed = results.filter((r) => !r.passed);
  return {
    scenarios: SCENARIOS.length,
    runs: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    failedIds: [...new Set(failed.map((r) => `${r.id}/${r.kind}`))],
    slowestMs: results.reduce((max, r) => Math.max(max, r.boundedMs), 0),
    results,
  };
}
