# Progress

Derived from the code, migrations and test runs, last reconciled **2026-11-09** (HEAD `4e35315` plus the
uncommitted phase 1b tree). Update
this file at the end of every task: move items between sections, change the date, and say what was
actually run. If this file and the code disagree, the code is right. Architecture lives in
`docs/architecture.md`; reasons in `docs/decisions/`.

## Done

| Area                 | What exists                                                                                                                                                                                                                                    | Where                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Auth and hardening   | Better Auth email/password and optional Google OAuth; trusted origins; PostgreSQL-backed rate limits (per client only with `AUTH_TRUSTED_PROXIES`); safe `?next=`; optimistic proxy; database errors sanitised                                 | `src/lib/auth*.ts`, `src/proxy.ts`, migration `0010`                         |
| Candidate profile    | Headline, summary, location, years, languages, work modes; skills (at most 50); experience (30), education (10) and projects (30) entries; completeness checklist; sectioned page ([ADR 0008](decisions/0008-structured-candidate-profile.md)) | `src/features/candidate-profile`, `0002`, `0006`, `0014`, `0015` (see below) |
| Job intake           | Create, list (pagination, status, follow-up-due and text filters), detail, edit, delete; six statuses                                                                                                                                          | `src/features/job-intake`, `0003` to `0005`, `0007`                          |
| Application tracking | Applied and follow-up dates, notes (max 100 per job), status history written in the status transaction                                                                                                                                         | `src/features/job-intake/tracking`, `0011`                                   |
| AI gateway           | Ollama and demo providers; timeout, size limit, schema validation; no retry or fallback; demo refused outside development and test                                                                                                             | `src/lib/ai`                                                                 |
| Job analysis         | Requirement extraction, grounding, skill dictionary `skills-v1` (about 45 skills), `job_analysis` state machine, quota (20 per rolling 24 h), pg-boss queue, retry, stale recovery, UI                                                         | `src/features/job-analysis`, `src/worker`, `0008`, `0009`                    |
| Match                | `match-v1` score computed on read, breakdown and skill states in the job page; never stored, never reaches a model                                                                                                                             | `src/features/job-matching`, `src/features/job-analysis`                     |
| Job drafts           | CV text tailoring and cover letters from a verified-local Ollama; allowlisted input, per-sentence grounding, one correction call, own-summary fallback, user edits kept apart, out-of-date flag, daily limit, queue, UI                        | `src/features/job-drafts`, `0012`, `0013`                                    |
| Evaluation           | `pnpm ai:eval` (6 fixtures; suites `extraction`, `drafts`, `validator`; `--compare`); `pnpm ai:eval:drafts` (pipeline, text checks, 36 fault-injection runs, review sheet, provenance)                                                         | `scripts/`, `src/lib/eval`, `src/features/*/eval`                            |
| UI shell             | Design tokens, light and dark themes, app shell, navigation, breadcrumbs, theme picker, form and layout primitives                                                                                                                             | `src/components`, `docs/DESIGN.md`                                           |
| Deployment path      | `Dockerfile` (web, worker, migrate roles), `docker-compose.prod.yml`, `.env.production.example`, `GET /api/health`; procedure, backup and rollback in `docs/deployment.md` (smoke-tested locally, not a verified production deployment)        | `Dockerfile`, `docker-compose.prod.yml`, `src/app/api/health`                |
| CI                   | Lint, typecheck, unit tests, migration check, migrations on a fresh database, integration tests, build, Playwright                                                                                                                             | `.github/workflows/ci.yml`                                                   |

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

Holdout 3 (2026-11-01, independent, after the holdout 2 fixes, commit `821e290`): 200 runs, CV 100/100,
letters 100/100, 226/226 schema-valid, no privacy violation, p95 50.2 s; all 9 computed criteria met.
The skills-only own paragraph and the separator rejections are gone; one raised skill level and two
implied GraphQL claims remain. Details in `docs/ai-eval.md`.

Google OAuth addition (2026-10-30): focused environment and Better Auth configuration tests passed (42
tests); focused lint and typecheck passed. The complete Google redirect/callback exchange is not run in CI
or locally without a real Google Cloud OAuth client and matching callback URI.

Structured profile, ADR 0008 (2026-11-03): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 94 files,
1367 tests passed; `pnpm test:integration` 17 files, 244 tests passed (migrations `0013` and `0014` applied
to the guarded `jobpilot_test` database only, as the harness does); `pnpm test:e2e` for the profile,
profile-entries, skills and navigation specs 47 of 47 passed. The full e2e suite ran three times with
the machine under heavy load from other projects (load average 27 to 38): 121, 129 and 129 of 132
passed, every failure a job save that took over 5 s (see Known issues); the four affected specs
then passed 55 of 55 with one worker. Migration `0014` is generated and **not applied**.

Profile integration, ADR 0008 phase 1b (2026-11-09, uncommitted working tree): `pnpm lint` and
`pnpm typecheck` clean; `pnpm test` 95 files, 1413 tests passed; `pnpm test:integration` 17 files, 246
tests passed; `pnpm test:e2e` for the drafts, profile-entries, profile, skills and navigation specs 59 of
59 passed with one worker (the other e2e specs were not run on this tree); `drizzle-kit check` clean;
`pnpm ai:eval --suite validator` 0 of 47 false acceptances, 3 of 21 false rejections. Holdout 5 with
`qwen2.5:7b-instruct`: 8 of 9 computed criteria met (`docs/ai-eval.md`).

**Migration state, read from the databases on 2026-11-09:** the development database `jobpilot` has
`0000` to `0013`, and not `0014` or `0015`. The guarded `jobpilot_test` database has all of them (the
test harness applies them). The current code needs `0014` and `0015` on any database it runs against.

## In progress

**P0 step 1, Profile integration (ADR 0008 phase 1b): implemented and measured, not complete.**
Uncommitted on `feat/drafting-auth-deploy`. Open before it can be called complete:

- Human audit of 40 drafts not done. The AI read-through found statements that go past the facts, so "0
  fabrications" is not met on a strict reading.
- Letter structural defect rate 0.16 (target 0.10); 24 of 100 letters hold only the opener and languages.
- A project with no contribution was named as personal work in one stored CV, in a sentence that does
  not cite the project, so the rule does not check it. A fix changes grounding and needs a new holdout.
- Migrations `0014` and `0015` not applied outside the test database (approval needed).

Committed on `feat/drafting-auth-deploy` (draft PR #2, CI green), not merged to `main` as of 2026-11-01:

- Grounding: the `unsupported_name` rule (`grounding.ts`, closes the e01/e04 gaps), the repeated-skill scan fix (`skill-scan.ts`, `demo-extraction.ts`), and the Next 16.4.3 / React 19.3.1 pin in `package.json`.
- The production deployment files and `docs/deployment.md`.
- Optional Google OAuth (Better Auth provider configuration, auth-screen action, environment contract and documentation). Google Cloud credentials and callback verification are still external setup.
- The draft evaluation command (`scripts/ai-eval-drafts.ts`, `src/features/job-drafts/eval/draft-{quality,reliability,provenance,suite}.ts` and tests, `ai:eval:drafts` script).
- This documentation restructure.
- Drafting reliability ([ADR 0007](decisions/0007-one-correction-call-for-drafts.md)): generation settings in the gateway (`temperature`, `num_predict`), prompts `v5`, per-sentence grounding with stricter embellishment rules, one correction call per attempt (`generate-draft.ts`, `correction.ts`), the own-summary fallback, the `unsupported_content` failure code (migration `0013`, generated, not applied), case-sensitive scanning for skill names that are ordinary words (`matchCase`), the 100-case draft holdout, `--split`, `--max-attempts` and `--rejudge`.

## Known issues

- **Drafts, from holdouts 2 and 3.** The four holdout 2 fixes (ADR 0007, "Revision 2") held on
  holdout 3. Still open: a dropped sentence can leave the next one opening "Additionally" (16 items on
  holdout 3) or cut a first paragraph after "With 2 years of professional experience," (3 skills-only
  letters); a level's reach ends at a verb, so "intermediate … and deploying … on Kubernetes" passes; a
  skill without evidence can be tied to another skill's work (GraphQL, 2 letters); one model call ran
  32 min past the 180 s timeout on holdout 2 (cause unknown, not seen on holdout 3).

- **Dev port clash (local only):** another project on this machine listens on 3001. The working tree
  carries an uncommitted `next dev -p 3002` in `package.json`; it is not committed because `.env`,
  `.env.example`, CI and the auth origin tests all use 3001, and auth POSTs from another port fail
  with 403. Run on 3001, or change all of them together.
- **Load-sensitive e2e (2026-11-03):** with the machine under heavy load, saving a new job can take
  longer than the 5 s `toHaveURL` wait in `e2e/jobs.spec.ts`, `drafts.spec.ts` and `analysis.spec.ts`
  (the page still shows "Saving…"); 2 to 11 tests failed per full run. The same specs on `ab49b73` (before
  ADR 0008) failed the same way under the same load, and all pass with `--workers=1`. Not investigated.
- **Flaky e2e:** `e2e/jobs.spec.ts:660` "application status works by keyboard alone" failed once in a full run and passed 3 of 3 alone. Cause not found.
- **Load-sensitive unit tests:** `src/worker/preflight.test.ts` (and once `src/test/repository-guard.test.ts`) time out at 5 s when the machine is busy.
- **Next.js:** the working tree pins 16.4.3 (installed and used for the image build); 16.4.0 reported a vulnerability notice. Whether the notice is gone and whether the e2e start-up flake went with it is not re-verified (e2e not run on this tree).
- **`pnpm format:check` fails** (2026-11-09) on `AGENTS.md`, `pnpm-workspace.yaml`, `tsconfig.json` and the generated `drizzle/meta/_journal.json` and `*_snapshot.json`. CI does not run it. Decide whether to ignore the generated files and reformat the rest.
- **Drafts on holdout (qwen2.5:7b-instruct):** cover letters 100 of 100, CVs 91 of 100 (target 0.95; all 9 failures are the skills-only candidate, which has nothing a summary can be built from), schema 312 of 312 calls, 0 privacy violations, 0 escapes after the metric fix. Missed: p95 latency 67 s (target 60 s), and 23 of 100 letters have one paragraph (thin profiles). The human audit of 40 drafts is not scored; reading entries found non-neutral wording that grounding keeps ("honed my skills", "eager to contribute"). Details in `docs/ai-eval.md`.
- **Draft model and `LLM_MODEL`:** drafts were tuned and measured on `qwen2.5:7b-instruct`; `llama3.2`, which the docs recommend for extraction, timed out on most draft runs. `LLM_DRAFT_MODEL` exists for this. `.env.example` leaves it commented out, and `.env` does not set it, so a local setup copied from the example drafts with `llama3.2` unless it is set; `.env.production.example` uses `qwen2.5:7b-instruct` for `LLM_MODEL`.
- **`test-results/` is emptied by `pnpm test:e2e`** (Playwright's output folder), and the eval scripts may only write there. Copy eval reports elsewhere before running e2e; the 2026-10-31 holdout files were lost this way.
- **Grounding false rejections:** 3 of 21 faithful corpus items (`f16`–`f18`) are rejected; the cost is a shorter draft, not a wrong one.
- **Grounding gaps:** `e01`/`e04` are closed by `unsupported_name`. It does not see a lower-case name or a capitalised word the candidate's evidence also uses; its false-rejection rate on real model output is unmeasured (one rejection in the qwen run, not inspected).
- **Long unbroken text** in job titles: an earlier fix was reverted in `d8b38a6`. The current code has `wrap-anywhere` on the list and detail pages and `e2e/jobs.spec.ts` has a `long text` block; not re-verified in this reconciliation.
- `EMBED_MODEL` is validated but unused.

## Next (planned, not started)

The owner set the P0 completion order on 2026-11-03 (phases in `docs/roadmap.md`). Each step is one
feature: inspect, write requirements, implement, test, update docs, commit. No migration is applied, no
branch merged and nothing deployed without approval.

1. **Profile integration:** ADR 0008 phase 1b: built and measured, not complete (see "In progress").
2. **Job management:** application deadlines, duplicate detection, organising by company, location and
   category.
3. **Job analysis:** required versus preferred qualifications, education and experience requirements,
   responsibilities and keywords, a plain explanation of what the employer expects; skill aliases
   (`postgres` and `postgresql` are different keys today); a real-model run on the extraction holdout.
4. **Matching:** an explanation built from the `match-v1` breakdown and improvement suggestions built
   from missing skills, both computed in code.
5. **Drafting:** thin (skills-only) profiles and the open grounding issues in Known issues; apply
   migrations `0014` and `0015` (approval needed) and score the human audit of 40 drafts from
   `eval-results/2026-11-09-holdout5/review.json`.
6. **Tracking:** interview and outcome records; whether to change the status list (a migration and a
   decision).
7. **Quality assurance:** accessibility, security, integration and e2e on desktop and mobile; the flaky
   e2e and `format:check` issues above.
8. **Deployment:** verify behind a real reverse proxy with HTTPS and `AUTH_TRUSTED_PROXIES`; the
   `ollama` sidecar and a job through the containerised worker; worker recovery after a database
   outage; a rollback drill; an image scan; a CI job that builds the image; an external error reporter
   (needs approval).

Postponed until P0 is done: CV upload and extraction ([ADR 0006](decisions/0006-storage-provider-abstraction.md)),
LinkedIn and GitHub imports, automated job discovery, interview preparation, career development,
notifications and reminders, analytics and a dashboard, semantic matching with pgvector, drafts in other
languages.

Not planned: automatic applications or external messages (project rule).
