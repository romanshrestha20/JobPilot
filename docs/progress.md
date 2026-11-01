# Progress

Derived from the code, migrations and test runs, last reconciled **2026-10-31** (HEAD `5758475`, plus uncommitted work). Update
this file at the end of every task: move items between sections, change the date, and say what was
actually run. If this file and the code disagree, the code is right. Architecture lives in
`docs/architecture.md`; reasons in `docs/decisions/`.

## Done

| Area                 | What exists                                                                                                                                                                                                                             | Where                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Auth and hardening   | Better Auth email/password and optional Google OAuth; trusted origins; PostgreSQL-backed rate limits (per client only with `AUTH_TRUSTED_PROXIES`); safe `?next=`; optimistic proxy; database errors sanitised                           | `src/lib/auth*.ts`, `src/proxy.ts`, migration `0010`          |
| Candidate profile    | Headline, summary, location, years, languages, work modes; skills (name, level, years, evidence; at most 50)                                                                                                                            | `src/features/candidate-profile`, `0002`, `0006`              |
| Job intake           | Create, list (pagination, status, follow-up-due and text filters), detail, edit, delete; six statuses                                                                                                                                   | `src/features/job-intake`, `0003` to `0005`, `0007`           |
| Application tracking | Applied and follow-up dates, notes (max 100 per job), status history written in the status transaction                                                                                                                                  | `src/features/job-intake/tracking`, `0011`                    |
| AI gateway           | Ollama and demo providers; timeout, size limit, schema validation; no retry or fallback; demo refused outside development and test                                                                                                      | `src/lib/ai`                                                  |
| Job analysis         | Requirement extraction, grounding, skill dictionary `skills-v1` (about 45 skills), `job_analysis` state machine, quota (20 per rolling 24 h), pg-boss queue, retry, stale recovery, UI                                                  | `src/features/job-analysis`, `src/worker`, `0008`, `0009`     |
| Match                | `match-v1` score computed on read, breakdown and skill states in the job page; never stored, never reaches a model                                                                                                                      | `src/features/job-matching`, `src/features/job-analysis`      |
| Job drafts           | CV text tailoring and cover letters from a verified-local Ollama; allowlisted input, per-sentence grounding, one correction call, own-summary fallback, user edits kept apart, out-of-date flag, daily limit, queue, UI | `src/features/job-drafts`, `0012`, `0013` (not applied)       |
| Evaluation           | `pnpm ai:eval` (6 fixtures; suites `extraction`, `drafts`, `validator`; `--compare`); `pnpm ai:eval:drafts` (pipeline, text checks, 36 fault-injection runs, review sheet, provenance)                                                  | `scripts/`, `src/lib/eval`, `src/features/*/eval`             |
| UI shell             | Design tokens, light and dark themes, app shell, navigation, breadcrumbs, theme picker, form and layout primitives                                                                                                                      | `src/components`, `docs/DESIGN.md`                            |
| Deployment path      | `Dockerfile` (web, worker, migrate roles), `docker-compose.prod.yml`, `.env.production.example`, `GET /api/health`; procedure, backup and rollback in `docs/deployment.md` (smoke-tested locally, not a verified production deployment) | `Dockerfile`, `docker-compose.prod.yml`, `src/app/api/health` |
| CI                   | Lint, typecheck, unit tests, migration check, migrations on a fresh database, integration tests, build, Playwright                                                                                                                      | `.github/workflows/ci.yml`                                    |

Last full runs (2026-10-29): `pnpm test` 1177 of 1179 passed (two worker preflight timeouts under heavy
load; pass with a longer timeout); `pnpm test:integration` 16 files, 235 tests passed; lint and typecheck
clean; `pnpm build` passed on retry; `pnpm test:e2e` 121 of 122 passed (see Known issues).

Runs on 2026-10-30 (working tree, Next 16.4.3, React 19.3.1): `pnpm typecheck` and `pnpm lint` clean;
`pnpm test` 87 files, 1215 tests passed; `docker build` and the production Compose stack as described in
`docs/deployment.md`. **Not re-run on this tree:** `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`
outside Docker (the image build ran `next build` and passed). `pnpm format:check` fails on files this
work did not touch (see Known issues).

Drafting reliability (2026-10-31, working tree): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 89
files, 1262 tests passed; `pnpm test:integration` 16 files, 236 tests passed (the worker tests that timed
out under eval load pass when the machine is idle); `pnpm test:e2e` 122 of 122 passed; `pnpm build`
passed; `pnpm ai:eval --suite validator` 68 items, 0 of 47 false acceptances, 3 of 21 false rejections;
real-model holdout run with `qwen2.5:7b-instruct` (200 runs) in `docs/ai-eval.md`. `pnpm format:check`
still fails on the files listed in Known issues. Migration `0013` is generated and **not applied**.

Holdout 2 (2026-10-31, independent, shipped trigger): 200 runs, CV 100/100, letters 99/100, 224/224
schema-valid, no privacy violation, p95 61.2 s (target 60 s, missed); details, the AI-performed 40-draft
audit and the holdout 1 comparison in `docs/ai-eval.md`. Unit tests for the model configuration and eval
paths (4 files, 77 tests) passed. Integration and e2e tests were **not** re-run after the trigger,
schema and own-paragraph changes. Migration `0013` is still **not applied** (needs `pnpm db:migrate`
with approval).

Google OAuth addition (2026-10-30): focused environment and Better Auth configuration tests passed (42
tests); focused lint and typecheck passed. The complete Google redirect/callback exchange is not run in CI
or locally without a real Google Cloud OAuth client and matching callback URI.

## In progress

Nothing is on a branch. Uncommitted in the working tree as of 2026-10-30:

- Grounding: the `unsupported_name` rule (`grounding.ts`, closes the e01/e04 gaps), the repeated-skill scan fix (`skill-scan.ts`, `demo-extraction.ts`), and the Next 16.4.3 / React 19.3.1 pin in `package.json`.
- The production deployment files and `docs/deployment.md`.
- Optional Google OAuth (Better Auth provider configuration, auth-screen action, environment contract and documentation). Google Cloud credentials and callback verification are still external setup.
- The draft evaluation command (`scripts/ai-eval-drafts.ts`, `src/features/job-drafts/eval/draft-{quality,reliability,provenance,suite}.ts` and tests, `ai:eval:drafts` script).
- This documentation restructure.
- Drafting reliability ([ADR 0007](decisions/0007-one-correction-call-for-drafts.md)): generation settings in the gateway (`temperature`, `num_predict`), prompts `v5`, per-sentence grounding with stricter embellishment rules, one correction call per attempt (`generate-draft.ts`, `correction.ts`), the own-summary fallback, the `unsupported_content` failure code (migration `0013`, generated, not applied), case-sensitive scanning for skill names that are ordinary words (`matchCase`), the 100-case draft holdout, `--split`, `--max-attempts` and `--rejudge`.

## Known issues

- **Drafts, from holdout 2.** Fixed in the working tree (ADR 0007, "Revision 2"; not yet measured on
  a new holdout): the job title counted as a candidate skill, "40,000" versus "40000", unchecked skill
  levels, and the skills-only own paragraph. Still open: a dropped sentence can leave the next one
  opening "Additionally"; one model call ran 32 min past the 180 s timeout (cause unknown);
  `.env.example` drafts with `LLM_MODEL=llama3.2`, which was never evaluated for drafts.

- **Flaky e2e:** `e2e/jobs.spec.ts:660` "application status works by keyboard alone" failed once in a full run and passed 3 of 3 alone. Cause not found.
- **Load-sensitive unit tests:** `src/worker/preflight.test.ts` (and once `src/test/repository-guard.test.ts`) time out at 5 s when the machine is busy.
- **Next.js:** the working tree pins 16.4.3 (installed and used for the image build); 16.4.0 reported a vulnerability notice. Whether the notice is gone and whether the e2e start-up flake went with it is not re-verified (e2e not run on this tree).
- **`pnpm format:check` fails** on `AGENTS.md`, `docs/ai-architecture.md`, `pnpm-workspace.yaml`, `tsconfig.json` and the generated `drizzle/meta/*_snapshot.json`. Not caused by this task and not reformatted, because several are uncommitted edits of someone else's; decide whether CI should ignore the snapshots.
- **Drafts on holdout (qwen2.5:7b-instruct):** cover letters 100 of 100, CVs 91 of 100 (target 0.95; all 9 failures are the skills-only candidate, which has nothing a summary can be built from), schema 312 of 312 calls, 0 privacy violations, 0 escapes after the metric fix. Missed: p95 latency 67 s (target 60 s), and 23 of 100 letters have one paragraph (thin profiles). The human audit of 40 drafts is not scored; reading entries found non-neutral wording that grounding keeps ("honed my skills", "eager to contribute"). Details in `docs/ai-eval.md`.
- **Draft model and `LLM_MODEL`:** drafts were tuned and measured on `qwen2.5:7b-instruct`; `llama3.2`, which the docs recommend for extraction, timed out on most draft runs. One `LLM_MODEL` serves both tasks; a separate draft model would be a new setting in `.env.example`, `env-schema.ts` and `factory.ts` (needs a decision).
- **`test-results/` is emptied by `pnpm test:e2e`** (Playwright's output folder), and the eval scripts may only write there. Copy eval reports elsewhere before running e2e; the 2026-10-31 holdout files were lost this way.
- **Grounding false rejections:** 3 of 21 faithful corpus items (`f16`–`f18`) are rejected; the cost is a shorter draft, not a wrong one.
- **Grounding gaps:** `e01`/`e04` are closed by `unsupported_name`. It does not see a lower-case name or a capitalised word the candidate's evidence also uses; its false-rejection rate on real model output is unmeasured (one rejection in the qwen run, not inspected).
- **Long unbroken text** in job titles: an earlier fix was reverted in `d8b38a6`. The current code has `wrap-anywhere` on the list and detail pages and `e2e/jobs.spec.ts` has a `long text` block; not re-verified in this reconciliation.
- `EMBED_MODEL` is validated but unused.

## Next (planned, not started)

In rough priority order:

1. Apply migration `0013` (approval needed), then a scored human audit of at least 40 accepted drafts from the holdout review sheet (re-run it; the 2026-10-31 sheet was lost).
2. Drafts for thin profiles (skills only, no evidence): today a CV fails and a letter has one paragraph. Options need a decision, for example a code-written summary from the skill facts.
3. Real-model evaluation on the extraction holdout.
4. Skill dictionary with aliases (today `postgres` and `postgresql` are different keys).
5. AI explanation of the match, grounded in the score breakdown (no code exists).
6. Follow-up reminders and notifications (dates exist; nothing acts on them).
7. CV upload and extraction with secure storage ([ADR 0006](decisions/0006-storage-provider-abstraction.md), proposed).
8. Deployment, remaining: verify behind a real reverse proxy with HTTPS and `AUTH_TRUSTED_PROXIES`; the `ollama` sidecar and a job through the containerised worker; worker recovery after a database outage; a rollback drill; an image scan; a CI job that builds the image; an external error reporter (needs approval).
9. Semantic matching with pgvector (extension enabled, no vector columns).
10. Later: interview preparation, job-source integrations, scheduled monitoring, analytics, a dashboard home page, drafts in other languages.

Not planned: automatic applications or external messages (project rule).
