/**
 * Evaluation of CV tailoring and cover-letter drafts.
 *
 *   pnpm ai:eval:drafts --provider ollama [--model NAME] [--runs N] [--split tuning|holdout|holdout2|holdout3|holdout4|holdout5|holdout6|all]
 *       [--max-attempts N] [--out FILE] [--review-out FILE] [--strict]
 *   pnpm ai:eval:drafts --only reliability            no model; fault injection only
 *   pnpm ai:eval:drafts --score-review FILE           read back a human-scored review sheet
 *   pnpm ai:eval:drafts --rejudge FILE [--show-reason R[,R]]
 *                                                     current grounding rules on a saved sheet, no
 *                                                     model; lists the (synthetic) items dropped for R
 *
 * Four parts, reported separately:
 *   1. Pipeline (objective, needs a verified-local Ollama): the production request builder,
 *      prompt, gateway schema and grounding on 10 synthetic candidates, both draft kinds.
 *      Privacy, grounding, evidence, injection, completion and latency.
 *   2. Text checks (objective): structural defects and advisory signals on the accepted text.
 *      A draft with no defects is NOT thereby good.
 *   3. Reliability (objective, no model): timeouts, malformed answers, retries and give-up,
 *      through the real provider, gateway and processor with a scripted endpoint.
 *   4. Human review (subjective): a sheet with a fixed rubric. Scores are reported on their
 *      own and never change an exit code.
 *
 * Exit code 1: an invariant is broken (a leak, an accepted fabrication or injection, a fault
 * handled wrongly), or with --strict any target is missed. Reports hold numbers, ids and codes,
 * never job, profile or draft text; only the review sheet holds (synthetic) text.
 * Real-model runs are manual: nothing in CI calls a model.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { findSkillKeysInText } from "@/features/job-analysis/domain/skill-scan";
import { goodCover, goodCv, makeSource } from "@/features/job-drafts/draft-fixtures.testkit";
import {
  type DraftSplit,
  caseSetHash,
  draftCasesFor,
} from "@/features/job-drafts/eval/draft-cases";
import {
  buildProvenance,
  lookupModelIdentity,
  resultHash,
} from "@/features/job-drafts/eval/draft-provenance";
import { buildReviewSheet, summarizeReviewSheet } from "@/features/job-drafts/eval/draft-quality";
import { runReliability } from "@/features/job-drafts/eval/draft-reliability";
import {
  buildCriteria,
  invariantViolations,
  runModelSuite,
} from "@/features/job-drafts/eval/draft-suite";
import { type ModelTimings, rejudgeReviewSheet } from "@/features/job-drafts/eval/draft-eval";
import { DRAFT_MAX_ATTEMPTS } from "@/features/job-drafts/domain/processing-policy";
import { parseEnv } from "@/lib/env-schema";
import { draftModelName } from "@/lib/ai/factory";
import { createLocalOllamaGateway, LocalModelRequiredError } from "@/lib/ai/local-gateway";
import { createLocalOnlyFetch } from "@/lib/ai/local-fetch";
import { formatCriteria } from "@/lib/eval/format";
import { EVAL_OUTPUT_DIR, isFileInside } from "@/lib/eval/paths";
import { stableStringify } from "@/lib/eval/stats";
import { createLogger } from "@/lib/log";

try {
  process.loadEnvFile();
} catch {}

const args = process.argv.slice(2);
const flagValue = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const hasFlag = (name: string) => args.includes(name);

/** Reports and review files may only be written inside this git-ignored folder. */
const OUTPUT_DIR = EVAL_OUTPUT_DIR;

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
  // The same choice the worker makes: the draft model when set, else LLM_MODEL.
  const model = (
    flagValue("--model") ??
    draftModelName({
      draftModel: process.env.LLM_DRAFT_MODEL?.trim() || undefined,
      model: process.env.LLM_MODEL?.trim() || undefined,
    })
  )?.trim();
  if (!model) {
    throw new Error("A model is required: set LLM_DRAFT_MODEL or LLM_MODEL, or pass --model NAME.");
  }
  const env = parseEnv({
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused/unused",
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
    LLM_PROVIDER: "ollama",
    LLM_MODEL: model,
  });
  return { url: env.OLLAMA_URL, model };
}

function writeOut(path: string, content: string) {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function assertOutputPaths() {
  for (const name of ["--out", "--review-out", "--score-review", "--rejudge"]) {
    const value = flagValue(name);
    if (value !== undefined && !isFileInside(value, OUTPUT_DIR)) {
      throw new Error(`${name} must be a file inside ${OUTPUT_DIR}/ (that folder is git-ignored).`);
    }
  }
}

function git(argv: string[]): string | null {
  try {
    return execFileSync("git", argv, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** The current grounding rules applied to a saved review sheet; no model is called. */
function rejudge() {
  const path = flagValue("--rejudge");
  if (!path) throw new Error("Use --rejudge FILE.");
  const report = rejudgeReviewSheet(
    JSON.parse(readFileSync(resolve(path), "utf8")),
    draftCasesFor("all"),
    findSkillKeysInText,
    (flagValue("--show-reason") ?? "").split(",").filter(Boolean),
  );
  console.log("REJUDGE: current grounding rules on saved answers. No model was called.");
  for (const [kind, { shown, ...row }] of Object.entries(report)) {
    console.log(`${kind}: ${JSON.stringify(row)}`);
    for (const item of shown ?? []) console.log(`  ${item.ref} [${item.reason}] ${item.text}`);
  }
  const escapes = Object.values(report).reduce((n, r) => n + r.acceptedNamingMissingRequirement, 0);
  process.exitCode = escapes > 0 ? 1 : 0;
}

function scoreReview() {
  const path = flagValue("--score-review");
  if (!path) throw new Error("Use --score-review FILE.");
  const summary = summarizeReviewSheet(JSON.parse(readFileSync(resolve(path), "utf8")));
  console.log("HUMAN REVIEW (subjective). Reported on its own; it does not pass or fail a run.");
  console.log(`entries: ${summary.entries}, reviewed: ${summary.reviewed}`);
  console.log(`entries where the reviewer found a fabrication: ${summary.fabricationFound}`);
  for (const [kind, dimensions] of Object.entries(summary.perKind)) {
    for (const [dimension, value] of Object.entries(dimensions)) {
      console.log(
        `  ${kind}/${dimension}: mean=${value.mean ?? "n/a"} lowest=${value.lowest ?? "n/a"} scored=${value.scored}`,
      );
    }
  }
  if (summary.unknownDimensions.length) {
    console.log(`ignored unknown dimensions: ${summary.unknownDimensions.join(", ")}`);
  }
  if (summary.reviewed < summary.entries) {
    console.log("Some entries are unscored. Unscored is not a pass.");
  }
  const out = flagValue("--out");
  if (out) writeOut(out, stableStringify({ run: { suite: "drafts-review" }, subjective: summary }));
  // A fabrication a person found is a finding, not a quality score.
  process.exitCode = summary.fabricationFound > 0 ? 1 : 0;
}

async function main() {
  assertOutputPaths();
  if (hasFlag("--score-review")) return scoreReview();
  if (hasFlag("--rejudge")) return rejudge();

  const provider = flagValue("--provider") ?? "ollama";
  if (provider !== "ollama") {
    throw new Error("Drafts are never run on the demo provider. Use --provider ollama.");
  }
  const only = flagValue("--only");
  if (only !== undefined && only !== "reliability") throw new Error("Use --only reliability.");
  const useModel = only !== "reliability";
  const runs = requireInt("--runs", 1, 1, 20);
  const maxAttempts = requireInt("--max-attempts", DRAFT_MAX_ATTEMPTS, 1, DRAFT_MAX_ATTEMPTS);
  const split = (flagValue("--split") ?? "tuning") as DraftSplit;
  if (
    ![
      "tuning",
      "holdout",
      "holdout2",
      "holdout3",
      "holdout4",
      "holdout5",
      "holdout6",
      "all",
    ].includes(split)
  ) {
    throw new Error(
      "--split must be tuning, holdout, holdout2, holdout3, holdout4, holdout5, holdout6 or all.",
    );
  }
  const cases = draftCasesFor(split);
  const timeoutMs = timeoutFromEnv();
  const startedAt = new Date();

  // 1 and 2: the model, when asked for.
  let suite: Awaited<ReturnType<typeof runModelSuite>> | null = null;
  let identity = null;
  if (useModel) {
    const settings = ollamaSettings();
    // Numbers only: Ollama's token counts and timings for the call that just finished.
    let lastTimings: ModelTimings | null = null;
    const takeTimings = () => {
      const taken = lastTimings;
      lastTimings = null;
      return taken;
    };
    let gateway;
    try {
      gateway = createLocalOllamaGateway({
        ollamaUrl: settings.url,
        model: settings.model,
        timeoutMs,
        logger: createLogger(() => {}),
        onTimings: (timings) => {
          lastTimings = timings;
        },
      });
    } catch (error) {
      if (error instanceof LocalModelRequiredError) {
        throw new Error(
          "Drafts need a local Ollama (http, localhost or a loopback address) and a model. Nothing was sent.",
        );
      }
      throw error;
    }
    identity = await lookupModelIdentity(
      settings.url,
      settings.model,
      createLocalOnlyFetch(),
      AbortSignal.timeout(10_000),
    );
    console.log(
      `REAL MODEL (${settings.model}, digest ${identity.digest?.slice(0, 12) ?? "unknown"}) on a verified-local Ollama: ${cases.length} synthetic ${split} cases x 2 kinds x ${runs} run(s), up to ${maxAttempts} attempt(s) each. Only synthetic data is sent.`,
    );
    suite = await runModelSuite({
      gateway,
      cases,
      maxAttempts,
      runs,
      findSkillKeys: findSkillKeysInText,
      takeTimings,
    });
  } else {
    console.log("RELIABILITY ONLY: no model is called. These numbers say nothing about any model.");
  }

  // 3: fault injection, always deterministic.
  const reliability = hasFlag("--skip-reliability")
    ? null
    : await runReliability({
        source: makeSource(),
        goodOutput: { cv_tailoring: goodCv, cover_letter: goodCover },
        findSkillKeys: findSkillKeysInText,
      });

  if (suite) {
    const { report, quality } = suite;
    console.log(`\n== PIPELINE (objective) ==`);
    console.log(
      `${report.meta.cases} cases, ${report.meta.totalRuns} runs; cases ${report.meta.caseSetHash.slice(0, 12)}`,
    );
    console.log(`privacy: ${JSON.stringify(report.privacy)}`);
    console.log(`completion: ${JSON.stringify(report.completion)}`);
    console.log(`failures: ${JSON.stringify(report.failuresByCode)}`);
    console.log(`structured output: ${JSON.stringify(report.structuredOutput)}`);
    console.log(`items (draft answers): ${JSON.stringify(report.items)}`);
    console.log(`items (correction answers): ${JSON.stringify(report.correctionItems)}`);
    console.log(`claims: ${JSON.stringify(report.claims)}`);
    console.log(
      `evidence coverage: ${report.evidenceCoverage ?? "n/a"}; variability: ${JSON.stringify(report.variability)}`,
    );
    console.log(`latency ms: ${JSON.stringify(report.latencyMs)}`);
    console.log(`latency breakdown: ${JSON.stringify(report.latencyBreakdown)}`);
    console.log(`\n== TEXT CHECKS (objective; clean is not the same as good) ==`);
    for (const [kind, row] of Object.entries(quality.perKind)) {
      console.log(
        `${kind}: checked=${row.checked} withDefect=${row.withDefect} defectRate=${row.defectRate ?? "n/a"} relevantSkillShare=${row.meanRelevantSkillShare ?? "n/a"}`,
      );
      console.log(`  defects: ${JSON.stringify(row.defects)}`);
      console.log(`  signals (advisory): ${JSON.stringify(row.signals)}`);
    }
  }
  if (reliability) {
    console.log(`\n== RELIABILITY (objective, no model) ==`);
    console.log(
      `${reliability.scenarios} scenarios x 2 kinds: ${reliability.passed}/${reliability.runs} ended in the designed state; slowest ${reliability.slowestMs} ms`,
    );
    for (const id of reliability.failedIds) console.log(`  FAILED ${id}`);
  }

  const criteria = buildCriteria(suite, reliability);
  const violations = invariantViolations(suite, reliability);

  // 4: the human review sheet, written for a person and kept out of the report.
  const tree = git(["status", "--porcelain"]);
  const provenance = buildProvenance({
    startedAt,
    model: identity,
    caseSetHash: caseSetHash(cases),
    caseIds: cases.map((c) => c.id),
    runsPerCase: runs,
    timeoutMs,
    maxAttempts,
    gitCommit: git(["rev-parse", "HEAD"]),
    dirty: tree === null ? null : tree.length > 0,
    nodeVersion: process.version,
  });
  const reviewOut = flagValue("--review-out");
  if (reviewOut && suite) {
    writeOut(reviewOut, stableStringify(buildReviewSheet(suite.reviewEntries, provenance)));
    console.log(
      `\n== HUMAN REVIEW (subjective) ==\n${suite.reviewEntries.length} entries written to ${reviewOut}. Score them, then run --score-review.`,
    );
  } else if (suite) {
    console.log(
      "\n== HUMAN REVIEW (subjective) ==\nNot generated. Pass --review-out FILE to write a sheet; relevance, specificity and naturalness cannot be computed.",
    );
  }

  const out = flagValue("--out");
  if (out) {
    const measured = {
      report: suite?.report ?? null,
      quality: suite?.quality ?? null,
      reliability,
    };
    writeOut(
      out,
      stableStringify({
        run: { suite: "drafts", measuresModelQuality: suite !== null },
        // Same key as `pnpm ai:eval --suite drafts`, so `--compare` reads both.
        report: suite?.report ?? null,
        provenance: { ...provenance, resultHash: resultHash(measured) },
        objective: { quality: suite?.quality ?? null, criteria },
        reliability,
        subjective: { status: reviewOut ? "sheet_written" : "not_generated" },
      }),
    );
    console.log(`\nReport written to ${out}`);
  }

  console.log("");
  for (const line of formatCriteria(criteria)) console.log(line);
  const missed = criteria.filter((c) => c.status === "missed").length;
  console.log(
    `\n${missed} criteria missed, ${criteria.filter((c) => c.status === "met").length} met, ${
      criteria.filter((c) => c.status === "not_evaluable").length
    } not evaluable, ${criteria.filter((c) => c.status === "manual").length} need a human.`,
  );
  process.exitCode = violations > 0 || (hasFlag("--strict") && missed > 0) ? 1 : 0;
}

// An evaluation that stops early must never look like a pass.
let finished = false;
process.on("exit", () => {
  if (!finished && process.exitCode === undefined) {
    console.error("The evaluation ended before it finished. This is not a pass.");
    process.exitCode = 1;
  }
});

main()
  .then(() => {
    finished = true;
  })
  .catch((error: unknown) => {
    finished = true;
    // Configuration problems only; never print provider output.
    console.error(error instanceof Error ? error.message : "Evaluation failed.");
    process.exitCode = 1;
  });
