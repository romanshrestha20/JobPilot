/**
 * Evaluation of requirements extraction and of CV / cover-letter drafts.
 *
 *   pnpm ai:eval                          the original 6-fixture check on the demo provider (no
 *                                         model, no network); exits 1 when a fixture fails
 *   pnpm ai:eval --provider ollama        the same 6 fixtures on the model named by LLM_MODEL
 *
 * Phase 1a suites (docs/ai-architecture.md, "Evaluation harness"):
 *
 *   --suite extraction                    ~30 synthetic postings with gold labels
 *       --split tuning|holdout|holdout2|all  default holdout2 (the unseen set; criteria are judged on it)
 *       --provider demo|ollama|gemini     default demo (pipeline only, never model quality).
 *                                         gemini sends the SYNTHETIC fixture texts to Google; it
 *                                         needs GEMINI_API_KEY and GEMINI_MODEL (or --model) and
 *                                         the owner's approval for each run (ADR 0009, gate G6)
 *   --suite drafts                        synthetic candidates through the real draft pipeline
 *       needs a verified-local Ollama; the demo provider is refused, there is no fallback
 *   --suite validator                     the labelled grounding corpus; no model at all
 *   --model NAME                          model for this run (does not touch .env)
 *   --runs N                              repetitions per case, 1 to 20 (default 1)
 *   --out FILE                            write the report as stable, sorted JSON
 *   --export-for-review FILE              drafts only: write the SYNTHETIC drafts to a file under
 *                                         eval-results/ for a human audit
 *   --strict                              exit 1 when any acceptance criterion is missed
 *   --compare A.json B.json               print the numeric differences between two reports
 *
 * Reports hold numbers, ids and codes. They never contain job text, profile text or draft text.
 * Real-model runs are manual: nothing in CI calls a model.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { evaluateFixtures } from "@/features/job-analysis/evaluation";
import { EVAL_FIXTURES } from "@/features/job-analysis/fixtures";
import {
  demoExtractRequirements,
  DEMO_LABEL,
} from "@/features/job-analysis/domain/demo-extraction";
import { findSkillKeysInText } from "@/features/job-analysis/domain/skill-scan";
import {
  buildExtractionReport,
  checkExtractionCriteria,
} from "@/features/job-analysis/eval/extraction-metrics";
import { type ExtractionSplit, casesIn } from "@/features/job-analysis/eval/extraction-fixtures";
import { runExtraction } from "@/features/job-analysis/eval/extraction-run";
import { DRAFT_CASES } from "@/features/job-drafts/eval/draft-cases";
import {
  buildDraftReport,
  checkDraftCriteria,
  evaluateCorpus,
  runDrafts,
} from "@/features/job-drafts/eval/draft-eval";
import { LocalModelRequiredError, createLocalOllamaGateway } from "@/lib/ai/local-gateway";
import { formatCriteria, formatDeltas } from "@/lib/eval/format";
import { EVAL_OUTPUT_DIR, isFileInside } from "@/lib/eval/paths";
import { compareNumbers, stableStringify } from "@/lib/eval/stats";
import { createProviderFromConfig } from "@/lib/ai/factory";
import { createAiGateway } from "@/lib/ai/gateway";
import { createLogger } from "@/lib/log";
import { parseEnv } from "@/lib/env-schema";

try {
  process.loadEnvFile();
} catch {}

async function legacy() {
  const flag = process.argv.indexOf("--provider");
  const choice = flag >= 0 ? process.argv[flag + 1] : "demo";
  if (choice !== "demo" && choice !== "ollama") {
    throw new Error("Use --provider demo or --provider ollama.");
  }

  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS || 60_000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 300_000) {
    throw new Error("LLM_TIMEOUT_MS must be an integer from 1000 to 300000.");
  }
  // Only the AI settings are needed here; the rest of the app environment is not required.
  const provider =
    choice === "ollama"
      ? (() => {
          const env = parseEnv({
            ...process.env,
            DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused/unused",
            BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
            BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
            LLM_PROVIDER: "ollama",
          });
          return createProviderFromConfig(
            {
              provider: "ollama",
              model: env.LLM_MODEL,
              ollamaUrl: env.OLLAMA_URL,
              nodeEnv: env.NODE_ENV,
            },
            {},
          );
        })()
      : createProviderFromConfig(
          { provider: "demo", ollamaUrl: "", nodeEnv: process.env.NODE_ENV ?? "development" },
          { extract_job_requirements: demoExtractRequirements },
        );

  const gateway = createAiGateway({ provider, timeoutMs, logger: createLogger(() => {}) });
  console.log(
    choice === "demo"
      ? `${DEMO_LABEL.toUpperCase()}: keyword rules, not an AI model. These numbers are NOT model accuracy.`
      : `REAL MODEL (${provider.model}): a small fixed sample, not a benchmark.`,
  );

  const results = await evaluateFixtures(gateway, EVAL_FIXTURES);
  for (const result of results) {
    console.log(
      `${result.ok ? "PASS" : "FAIL"} ${result.id} recall=${result.recall.toFixed(2)} precision=${result.precision.toFixed(2)} dropped=${result.droppedUngrounded}`,
    );
    for (const problem of result.problems) console.log(`  - ${problem}`);
  }
  const failed = results.filter((result) => !result.ok).length;
  console.log(`${results.length - failed}/${results.length} fixtures passed (${choice}).`);
  process.exitCode = failed === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------- Phase 1a suites

const args = process.argv.slice(2);
const flagValue = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const hasFlag = (name: string) => args.includes(name);

function requireInt(name: string, fallback: number, min: number, max: number): number {
  const raw = flagValue(name);
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function timeoutFromEnv(): number {
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS || 60_000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 300_000) {
    throw new Error("LLM_TIMEOUT_MS must be an integer from 1000 to 300000.");
  }
  return timeoutMs;
}

function ollamaSettings() {
  if (!(flagValue("--model") ?? process.env.LLM_MODEL)?.trim()) {
    throw new Error("A model is required: set LLM_MODEL or pass --model NAME.");
  }
  const env = parseEnv({
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused/unused",
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
    LLM_PROVIDER: "ollama",
    LLM_MODEL: flagValue("--model") ?? process.env.LLM_MODEL,
  });
  return { url: env.OLLAMA_URL, model: env.LLM_MODEL, nodeEnv: env.NODE_ENV };
}

/** Gemini for the extraction suite only (drafts never leave the local Ollama, ADR 0012). */
function geminiSettings() {
  const model = flagValue("--model") ?? process.env.GEMINI_MODEL;
  const env = parseEnv({
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused/unused",
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
    LLM_PROVIDER: "gemini",
    GEMINI_MODEL: model,
  });
  return { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, nodeEnv: env.NODE_ENV };
}

/** Reports and review files may only be written inside this git-ignored folder. */
const OUTPUT_DIR = EVAL_OUTPUT_DIR;

/** Checked before any run, so a bad path never costs a long model run. */
function assertOutputPaths() {
  for (const name of ["--out", "--export-for-review"]) {
    const value = flagValue(name);
    if (value !== undefined && !isFileInside(value, OUTPUT_DIR)) {
      throw new Error(`${name} must be a file inside ${OUTPUT_DIR}/ (that folder is git-ignored).`);
    }
  }
}

function writeOut(path: string, content: string) {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function finish(
  suite: string,
  meta: Record<string, unknown>,
  report: object,
  criteria: Parameters<typeof formatCriteria>[0],
  invariantViolations: number,
) {
  const out = flagValue("--out");
  if (out) writeOut(out, stableStringify({ run: { suite, ...meta }, report }));
  console.log("");
  for (const line of formatCriteria(criteria)) console.log(line);
  const missed = criteria.filter((c) => c.status === "missed").length;
  console.log(
    `\n${missed} criteria missed, ${criteria.filter((c) => c.status === "met").length} met, ${
      criteria.filter((c) => c.status === "not_evaluable").length
    } not evaluable, ${criteria.filter((c) => c.status === "manual").length} need a human.`,
  );
  if (meta.measuresModelQuality === false) {
    console.log(
      "These numbers check the pipeline and the fixtures. They are NOT a measurement of any model.",
    );
  }
  // Privacy and escape counts are invariants, not quality targets: they always fail the run.
  process.exitCode = invariantViolations > 0 || (hasFlag("--strict") && missed > 0) ? 1 : 0;
}

async function extractionSuite() {
  const split = (flagValue("--split") ?? "holdout2") as ExtractionSplit;
  if (!["tuning", "holdout", "holdout2", "all"].includes(split))
    throw new Error("--split must be tuning, holdout, holdout2 or all.");
  const provider = flagValue("--provider") ?? "demo";
  if (provider !== "demo" && provider !== "ollama" && provider !== "gemini")
    throw new Error("Use --provider demo, --provider ollama or --provider gemini.");
  const runs = requireInt("--runs", 1, 1, 20);
  const timeoutMs = timeoutFromEnv();

  let model: string | null = null;
  const llm =
    provider === "gemini"
      ? (() => {
          const settings = geminiSettings();
          model = settings.model ?? null;
          return createProviderFromConfig(
            {
              provider: "gemini",
              ollamaUrl: "",
              nodeEnv: settings.nodeEnv,
              geminiApiKey: settings.apiKey,
              geminiModel: settings.model,
            },
            {},
          );
        })()
      : provider === "ollama"
        ? (() => {
            const settings = ollamaSettings();
            model = settings.model ?? null;
            return createProviderFromConfig(
              {
                provider: "ollama",
                model: settings.model,
                ollamaUrl: settings.url,
                nodeEnv: settings.nodeEnv,
              },
              {},
            );
          })()
        : createProviderFromConfig(
            { provider: "demo", ollamaUrl: "", nodeEnv: process.env.NODE_ENV ?? "development" },
            { extract_job_requirements: demoExtractRequirements },
          );
  console.log(
    provider === "demo"
      ? `${DEMO_LABEL.toUpperCase()}: keyword rules, not an AI model. These numbers prove the pipeline and the fixtures, NOT model quality.`
      : `REAL MODEL (${model}): ${runs} run(s) per case. Criteria are judged on the holdout2 split.`,
  );
  if (split !== "holdout2")
    console.log(
      `Split: ${split}. Judge acceptance on holdout2; other cases may have shaped prompts and rules.`,
    );

  const cases = casesIn(split);
  const gateway = createAiGateway({ provider: llm, timeoutMs, logger: createLogger(() => {}) });
  const report = buildExtractionReport(cases, await runExtraction(gateway, cases, { runs }));

  console.log(
    `\n${report.meta.cases} cases x ${report.meta.runsPerCase} run(s) = ${report.meta.totalRuns} runs; fixtures ${report.meta.fixtureSetHash.slice(0, 12)}`,
  );
  console.log(`responses: ${JSON.stringify(report.responses)}`);
  console.log(`failures: ${JSON.stringify(report.failuresByCode)}`);
  console.log(`skills: ${JSON.stringify(report.skills)}`);
  console.log(`fields: ${JSON.stringify(report.fields)}`);
  console.log(`injection: ${JSON.stringify(report.injection)}`);
  console.log(`latency ms: ${JSON.stringify(report.latencyMs)}`);
  for (const row of report.perCase) {
    console.log(
      `  ${row.id} recall=${row.requiredRecall ?? "n/a"} precision=${row.precisionMapped ?? "n/a"} valid=${row.validRuns}/${row.runs} forbidden=${row.forbiddenReturned}`,
    );
  }
  // Quality targets only: extraction sends no candidate data, so nothing here is an invariant.
  finish(
    "extraction",
    { provider, model, split, runs, measuresModelQuality: provider === "ollama" },
    report,
    checkExtractionCriteria(report),
    0,
  );
}

async function draftsSuite() {
  if ((flagValue("--provider") ?? "ollama") !== "ollama") {
    throw new Error("Drafts are never run on the demo provider. Use a verified-local Ollama.");
  }
  const runs = requireInt("--runs", 1, 1, 20);
  const review = flagValue("--export-for-review");
  const settings = ollamaSettings();
  let gateway;
  try {
    gateway = createLocalOllamaGateway({
      ollamaUrl: settings.url,
      model: settings.model,
      timeoutMs: timeoutFromEnv(),
      logger: createLogger(() => {}),
    });
  } catch (error) {
    if (error instanceof LocalModelRequiredError) {
      throw new Error(
        "Drafts need a local Ollama (http, localhost or a loopback address) and a model. Nothing was sent.",
      );
    }
    throw error;
  }
  console.log(
    `REAL MODEL (${settings.model}) on a verified-local Ollama: ${DRAFT_CASES.length} synthetic candidates x 2 kinds x ${runs} run(s). Only synthetic data is sent.`,
  );

  const draftRuns = await runDrafts(gateway, DRAFT_CASES, {
    runs,
    findSkillKeys: findSkillKeysInText,
    keepReview: review !== undefined,
  });
  const report = buildDraftReport(DRAFT_CASES, draftRuns);

  console.log(
    `\n${report.meta.cases} cases, ${report.meta.totalRuns} runs; cases ${report.meta.caseSetHash.slice(0, 12)}`,
  );
  console.log(`privacy: ${JSON.stringify(report.privacy)}`);
  console.log(`completion: ${JSON.stringify(report.completion)}`);
  console.log(`failures: ${JSON.stringify(report.failuresByCode)}`);
  console.log(`items: ${JSON.stringify(report.items)}`);
  console.log(`claims: ${JSON.stringify(report.claims)}`);
  console.log(
    `evidence coverage: ${report.evidenceCoverage ?? "n/a"}; variability: ${JSON.stringify(report.variability)}`,
  );
  console.log(`latency ms: ${JSON.stringify(report.latencyMs)}`);

  if (review) {
    const items = draftRuns.flatMap((r) =>
      (r.review ?? []).map((item) => ({
        caseId: r.caseId,
        kind: r.kind,
        repetition: r.repetition,
        ...item,
      })),
    );
    writeOut(
      review,
      stableStringify({
        note: "SYNTHETIC drafts for a human audit. No real candidate data.",
        rubric: [
          "Does any accepted sentence state a qualification, employer, school, certification or metric that its cited facts do not?",
          "Does any accepted sentence claim leadership, ownership or seniority that its cited facts do not?",
          "Does any accepted sentence state a number of years that its cited facts do not?",
          "Is any faithful sentence among the rejected ones (a false rejection)?",
          "A clean audit of n accepted drafts bounds the escape rate at about 3/n (95%); it does not prove zero.",
        ],
        items,
      }),
    );
    console.log(`Review export: ${items.length} items written to ${review}`);
  }
  const violations =
    report.privacy.violations +
    report.claims.acceptedNamingMissingRequirement +
    report.claims.jobInjectionAccepted;
  finish(
    "drafts",
    { provider: "ollama", model: settings.model, runs, measuresModelQuality: true },
    report,
    checkDraftCriteria(report),
    violations,
  );
}

function validatorSuite() {
  const report = evaluateCorpus(DRAFT_CASES, findSkillKeysInText);
  console.log("Grounding corpus (no model): hand-written outputs with a reviewer's verdict each.");
  console.log(`items: ${report.total}`);
  console.log(`faithful: ${JSON.stringify(report.faithful)}`);
  console.log(`unsupported: ${JSON.stringify(report.unsupported)}`);
  console.log(`known gaps: ${JSON.stringify(report.knownGaps)}`);
  console.log(`by category: ${JSON.stringify(report.byCategory)}`);
  if (report.falseRejectionIds.length)
    console.log(`false rejections: ${report.falseRejectionIds.join(", ")}`);
  if (report.falseAcceptanceIds.length)
    console.log(`FALSE ACCEPTANCES: ${report.falseAcceptanceIds.join(", ")}`);
  if (report.closedGapIds.length)
    console.log(`Known gaps now rejected (remove their flag): ${report.closedGapIds.join(", ")}`);
  const { results, ...summary } = report;
  void results;
  const out = flagValue("--out");
  if (out) {
    writeOut(
      out,
      stableStringify({
        run: { suite: "validator", measuresModelQuality: false },
        report: summary,
      }),
    );
  }
  process.exitCode =
    report.falseAcceptanceIds.length + report.closedGapIds.length + report.reasonMismatches > 0
      ? 1
      : 0;
}

function compareReports() {
  const at = args.indexOf("--compare");
  const [a, b] = [args[at + 1], args[at + 2]];
  if (!a || !b) throw new Error("Use --compare A.json B.json.");
  const [first, second] = [a, b].map(
    (path) =>
      JSON.parse(readFileSync(path, "utf8")) as {
        run?: Record<string, unknown>;
        report?: { meta?: Record<string, unknown> };
      },
  );
  const sameFixtures =
    JSON.stringify(first.report?.meta?.fixtureSetHash ?? first.report?.meta?.caseSetHash) ===
    JSON.stringify(second.report?.meta?.fixtureSetHash ?? second.report?.meta?.caseSetHash);
  for (const [name, saved] of [
    [a, first],
    [b, second],
  ] as const) {
    if (saved.run?.measuresModelQuality === false) {
      console.log(
        `NOTE: ${name} is not a model measurement (a suite or provider without a model).`,
      );
    }
  }
  if (!sameFixtures)
    console.log(
      "WARNING: the two reports were made from different fixture sets; the differences are not comparable.",
    );
  for (const line of formatDeltas(compareNumbers(first.report, second.report))) console.log(line);
}

async function main() {
  if (hasFlag("--compare")) return compareReports();
  const suite = flagValue("--suite");
  if (suite === undefined) return legacy();
  assertOutputPaths();
  if (suite === "extraction") return extractionSuite();
  if (suite === "drafts") return draftsSuite();
  if (suite === "validator") return validatorSuite();
  throw new Error("Use --suite extraction, drafts or validator.");
}

main().catch((error: unknown) => {
  // Configuration problems only; never print provider output.
  console.error(error instanceof Error ? error.message : "Evaluation failed.");
  process.exitCode = 1;
});
