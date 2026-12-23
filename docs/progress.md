# Progress

Derived from the code, migrations and test runs, last reconciled **2026-12-17** (branch
`feat/mvp-completion`, the expanded-P0 pass). Update
this file at the end of every task: move items between sections, change the date, and say what was
actually run. If this file and the code disagree, the code is right. Architecture lives in
`docs/architecture.md`; reasons in `docs/decisions/`.

## Done

| Area                 | What exists                                                                                                                                                                                                                                                            | Where                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Auth and hardening   | Better Auth email/password and optional Google OAuth; trusted origins; PostgreSQL-backed rate limits (per client only with `AUTH_TRUSTED_PROXIES`); safe `?next=`; optimistic proxy; database errors sanitised                                                         | `src/lib/auth*.ts`, `src/proxy.ts`, migration `0010`                         |
| Candidate profile    | Headline, summary, location, years, languages, work modes; skills (at most 50); experience (30), education (10) and projects (30) entries; completeness checklist; sectioned page ([ADR 0008](decisions/0008-structured-candidate-profile.md))                         | `src/features/candidate-profile`, `0002`, `0006`, `0014`, `0015` (see below) |
| Job intake           | Create, list (pagination, status, follow-up-due, closing-soon, text, company, location and category filters with counts), detail, edit, delete; six statuses; application deadline and category; duplicate warning with "Save anyway"                                  | `src/features/job-intake`, `0003` to `0005`, `0007`, `0016`                  |
| Application tracking | Applied and follow-up dates, notes (max 100 per job), interview records with results (max 30 per job), status history written in the status transaction                                                                                                                | `src/features/job-intake/tracking`, `0011`, `0018`                           |
| AI gateway           | Gemini primary and Groq secondary production adapters; Ollama and demo explicit local/test compatibility adapters; timeout, size limit, schema validation; no retry or fallback                                                                                        | `src/lib/ai`                                                                 |
| Job analysis         | Requirement extraction, grounding, skill dictionary `skills-v1` (about 45 skills), `job_analysis` state machine, quota (20 per rolling 24 h), pg-boss queue, retry, stale recovery, UI                                                                                 | `src/features/job-analysis`, `src/worker`, `0008`, `0009`                    |
| Match                | `match-v1` score computed on read, breakdown and skill states, code-written explanation and suggestions with estimates in the job page; never stored, never reaches a model                                                                                            | `src/features/job-matching`, `src/features/job-analysis`                     |
| Job drafts           | CV text tailoring and cover letters through the task-selected candidate gateway; Gemini/Groq production routes are gated, with verified-local Ollama only as local/test compatibility; allowlisted input, grounding, correction, edits, freshness, quota, queue and UI | `src/features/job-drafts`, `0012`, `0013`                                    |
| Evaluation           | `pnpm ai:eval` (6 fixtures; suites `extraction`, `drafts`, `validator`; `--compare`); `pnpm ai:eval:drafts` (pipeline, text checks, 36 fault-injection runs, review sheet, provenance)                                                                                 | `scripts/`, `src/lib/eval`, `src/features/*/eval`                            |
| UI shell             | Design tokens, light and dark themes, app shell, navigation, breadcrumbs, theme picker, form and layout primitives                                                                                                                                                     | `src/components`, `docs/DESIGN.md`                                           |
| Deployment path      | `Dockerfile` (web, worker, migrate roles), `docker-compose.prod.yml`, `.env.production.example`, `GET /api/health`; procedure, backup and rollback in `docs/deployment.md` (smoke-tested locally, not a verified production deployment)                                | `Dockerfile`, `docker-compose.prod.yml`, `src/app/api/health`                |
| CI                   | Lint, typecheck, unit tests, migration check, migrations on a fresh database, integration tests, build, Playwright                                                                                                                                                     | `.github/workflows/ci.yml`                                                   |

## Repository stabilization (2026-12-17)

- Removed only the confirmed malformed log content from the local `.env`; a mode-600 backup is held
  outside the repository. Valid credentials were not printed or changed. The local origin is now
  documented as `http://localhost:3002`; provider consoles still need the matching Google and LinkedIn
  callback URLs configured manually.
- PostgreSQL 17 and ClamAV are healthy. The development database is reachable and its migration ledger
  contains the hashes for `0025_nosy_snowbird` and `0026_mean_fat_cobra`, matching the local SQL files.
  The expected expanded-profile, onboarding and account-deletion tables, columns, indexes and
  constraints are present. No development migration or ledger repair was performed.
- A mode-600 custom-format development backup was created and archive-verified at
  `/private/tmp/jobpilot-development-20261217.dump`.
- The isolated `jobpilot_test` database passed the migration-backed integration suite: 20 files and
  272 tests. The E2E baseline was 109 passed and 39 failed; after stabilization, two consecutive full
  native-Turbopack runs passed 148 of 148 tests each against the guarded test database and fake
  Ollama/S3 services.
- The E2E failures were grouped into outdated accessible-name/page-copy expectations, ambiguous test
  locators, provider credentials leaking from the developer environment, and a CSS build-path issue.
  The application’s mobile navigation, overflow handling, CV worker workflow, account settings and
  profile behavior passed after the fixes; no assertions were weakened.
- Production builds no longer fetch Google Fonts. The native Turbopack build passes in an isolated
  `NEXT_DIST_DIR`; a default `.next` build conflicts with the active local dev server and is not a
  valid concurrent verification path. The onboarding page remains explicitly blocking under Next 16
  Cache Components because it reads authenticated runtime data.
- `pnpm test` passed with 132 files and 1,709 tests; `pnpm typecheck`, `pnpm format:check`,
  `pnpm exec drizzle-kit check`, and the isolated integration suite pass. Lint has four warnings in the
  existing modernize hook and no errors. No development migrations or the live migration ledger were
  modified.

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

P0 steps 1 and 2 (2026-11-18 to 19). Step 1 committed as `5af07cb` after `pnpm lint`, `pnpm typecheck`,
`pnpm test` (1426 passed; `src/worker/preflight.test.ts` timed out once at load average 45 and passed
alone), `pnpm test:integration` (17 files, 246 passed) and `pnpm test:e2e` for the drafts,
profile-entries, profile, skills and navigation specs (59 of 59, one worker). The same commit moves Next.js
and `eslint-config-next` from 16.4.3 to 16.4.6: `next build` stopped with a security advisory on 16.4.3,
which blocked e2e, CI and the image build. Holdout 6 ran on that commit (`docs/ai-eval.md`): 8 of 9
computed criteria met, letter defect rate 0.02; latency missed because the machine was swapping. Step 2
(job management, uncommitted): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 96 files, 1441 passed
(after a fix to `listDuplicateCandidates` that `repository-guard.test.ts` found); `pnpm test:integration`
17 files, 253 passed; `drizzle-kit check` clean; full `pnpm test:e2e` 137 of 137 passed (two workers).

**Migration `0017` (2026-11-29):** generated; applied to `jobpilot_test` by the test harness and, on
2026-12-01, to the local `jobpilot` database (`pnpm db:migrate`, after a `pg_dump`; the 6 existing
`job_analysis` rows kept). Production needs `0013` to `0017`.

**Migration `0018` (2026-12-01):** the new `application_interview` table (additive). Applied to
`jobpilot_test` by the test harness and to the local `jobpilot` database. Read from the databases on
2026-12-01: `jobpilot` has `0000` to `0018` (19 entries), `jobpilot_test` the same. Production needs
`0013` to `0018`.

**Migration state, read from the databases on 2026-11-19:** the local development database `jobpilot`
has `0000` to `0016` (applied with the owner's approval, 2026-11-18 and 19). The guarded `jobpilot_test`
database has all of them (the test harness applies them). No other database exists. Production will need
`0013` to `0016` as an explicit deploy step (`docs/deployment.md`).

## In progress

**P1 foundation (owner, 2026-12-13).** Portfolio import has a GitHub provider, review UI, provenance
storage and user-edit-safe re-import code (`d94fb00`). The normalized job-discovery provider layer
and an Arbeitnow adapter are implemented with tests. Dashboard metrics, saved searches, tags, bulk
status/delete actions and CSV export are implemented (`1c5a91f`, `6ea9ec5`). Earlier notes said
migrations `0020` and `0021` still needed application; the latest repository record states that
migrations `0020`–`0024` are generated and applied to the local development database.
The discovery UI is now opt-in via `JOB_DISCOVERY_PROVIDERS`, validates provider URLs, saves through the
normal duplicate/provenance path and records an import audit event. It supports the Arbeitnow and
Remotive public APIs; Remotive results retain the required source link and attribution. Dashboard
insights now include seven-day activity, application/interview/offer conversion rates, requested skills
from completed analyses and computed next actions. Bulk organization includes status changes, archive
(withdrawn), deletion, tags and export. Migrations `0020`–`0024` are generated and applied to the local
development database; full browser coverage remains open.

**Expanded P0 (owner, 2026-12-03; ADRs 0016 to 0020).** Implemented and committed as `45c09c6`
after owner approval. Migration `0019` is applied to the local development database `jobpilot` and
the `*_test` database.
"Implemented" below means code plus passing automated tests against stand-ins (in-memory Better Auth,
a stubbed LinkedIn token endpoint, a fake S3, a stand-in model, no scanner in e2e). **No capability
counts as done, and P0 is not complete,** until the owner steps after the table are done.

| Capability                      | Status                                                                                                                                                                                                                                                         | Where                                                                                                                                  | Switched off / blocked                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Google sign-in, account linking | implemented: no implicit linking by e-mail, link and unlink from `/account` with a sign-in under 10 minutes old, no provider token or picture stored, audit rows                                                                                               | `src/lib/auth*.ts`, `src/app/(app)/account/`, `src/components/auth/`                                                                   | real round trip needs the owner's Google OAuth client                                                        |
| CV upload and extraction        | implemented: consent, file gate, private storage (`local` dev/test, Cloudinary authenticated raw assets or `s3` in production), ClamAV before parsing, bounded PDF/DOCX parsing, local Ollama extraction, grounding, review, deletion, 30-day retention, audit | `src/features/cv-import/`, `src/lib/storage/`, `src/lib/malware-scan.ts`, `src/app/(app)/profile/import/`, `src/app/api/cv-documents/` | Gemini/Mistral CV extraction (no switch exists); production storage/scanner still need deployment validation |
| LinkedIn sign-in                | implemented: OIDC sign-in and linking, name and e-mail only                                                                                                                                                                                                    | same as Google                                                                                                                         | professional-history import (ADR 0019); real round trip needs the owner's LinkedIn app                       |
| Job import from a link          | implemented: Greenhouse and Lever adapters, link never fetched, hardened JSON fetch, plain text, review in the normal form, signed provenance, hourly limit                                                                                                    | `src/features/job-intake/import/`, `src/lib/net/`                                                                                      | off until the owner confirms the API terms and sets `JOB_IMPORT_SOURCES`                                     |
| Cross-cutting                   | `audit_event`, env contract, compose `clamav` profile (not deployed), docs                                                                                                                                                                                     | `src/lib/audit*.ts`, `src/lib/env-schema.ts`, compose files                                                                            | none                                                                                                         |

Cloudinary storage was added on 2026-12-17 as an alternative production backend (ADR 0027). It uses
server-signed `raw/authenticated` assets and does not change the local-only CV extraction boundary.
Focused storage and environment tests passed (38/38); the full unit suite passed (1,704/1,704).

Account deletion was implemented on 2026-12-17 (ADR 0025): immediate deactivation and session removal,
14-day scheduled purge, storage-first CV deletion, cascade deletion of operational rows, and an
irreversible email-hash tombstone. The generated migration is `0025_nosy_snowbird.sql`; the full
migration chain passed in a disposable Docker database, and the local Docker development database has
the migration applied. The full PostgreSQL/pg-boss integration suite passed 272/272.
The official multi-architecture `clamav/clamav-debian:stable` image replaced the Alpine tag, and a live
clean/EICAR check returned `clean`/`infected`.

CV import reliability follow-up: storage failures now attempt compensating object deletion and remove
the database row when cleanup succeeds, so failed uploads do not accumulate visible records or consume
the stored-file limit. The current Cloudinary credentials authenticate successfully, but the account
rejects raw uploads with `403` because the API key lacks the `create` permission; deletion is allowed.
Enable upload/create permission for the same key or provide a permitted key. SHA-256 duplicate detection
still needs a schema change and migration approval. CV extraction remains verified-local Ollama under
ADRs 0017 and 0020; Groq and Gemini are not enabled for CV text.

CV product quotas were removed on 2026-12-17: users may retain and upload multiple CVs without the
previous stored-document or rolling daily-upload cap. The 5 MB request bound and parser safety bounds
remain to protect the service from untrusted files.

Checks run on 2026-12-13 (all local, no paid model call and no job board contacted): `pnpm lint` and
`pnpm typecheck` pass; `pnpm format:check` is blocked by a pre-existing `.github/modernize` file;
`pnpm test` is 1651 of 1655 (four worker preflight tests time out under the local Node/tsx runtime);
`pnpm test:integration` is 271 of 271; `pnpm test:e2e` is 146 of 148 (the two CV-import flows wait
for Suggestions ready because the ClamAV image has no ARM64 manifest and could not start).
Running the integration and e2e suites at the same time makes integration tests fail (they share the
`*_test` database); run them one after the other.

Second pass the same day, against the owner's detailed brief (acceptance criteria per milestone):

- **Fixed: a double submit of the CV review could add the same roles, education and projects twice.**
  The review is now claimed (conditional UPDATE) before the first profile write; a claim that added
  nothing is released so the user can correct the values; `cv.applied` is audited only when something
  was added (ADR 0017, decision 13). Unit and integration tests.
- **Callback tests:** denied consent, forged, missing, cookie-less and replayed state for Google and
  LinkedIn, the LinkedIn round trip (token endpoint stubbed), the LinkedIn e-mail conflict, LinkedIn
  link and unlink, and the scopes, PKCE and redirect URI in each authorization URL
  (`src/lib/auth-linking.test.ts`, 16 tests, exact error codes).
- **Observability:** refused job links are logged (`job.import_refused`, code only); a failed import
  logs the fetch's own code, and a non-public DNS answer has its own code (`blocked_address`).
- **Accessibility:** `/account` and `/profile/import` added to the one-`main`/one-`h1` and 375px checks;
  the filled CV review form is checked at 375px and for a name on every field.
- **Docs:** ADR 0020 (which provider may see which data); a threat model table in `docs/security.md`;
  a release checklist in `docs/deployment.md`; the unsupported-source message now reads "This job
  source is not supported yet."

**Where the build differs from the brief, on purpose** (each is the owner's to overrule):

- CV statuses are `pending`, `scanning`, `extracting`, `ready`, `rejected`, `failed`. "Reviewed" is
  `review_outcome` with `reviewed_at`; "deleted" means the row is gone (immediately on request, or by
  the 30-day purge). There is no `pending_upload`: the upload is one request.
- Rejected files are deleted at once, not quarantined: nothing unsafe is kept to be exposed.
- No contact details, name or certifications are extracted: the profile has no such fields and ADR
  0017 does not collect contact data. "Source evidence" is grounding (a suggestion is kept only if its
  text is in the CV); there is no confidence score.
- No pg-boss dead-letter queue: bounded retries, then `failed: retries_exhausted` from the recovery
  sweep, shown to the user (ADR 0017).
- LinkedIn fills nothing in the profile: OIDC grants no headline, the picture is not stored (ADR 0016),
  and the profile has no name field. The name is used only when a new account is created. There is no
  "professional import" flag: ADR 0019 chose no code path at all over a switched-off flag.
- A job import is not a saved draft: it fills the "Add a job" form and nothing is stored until the
  user submits it. Provenance kept: the link, `import_source`, `imported_at`. Not kept: a separate
  normalised identifier (it is derived from the link) and an adapter version (there is one version);
  adding them needs a change to migration `0019`.

Owner steps before these count as done: review and approve the commit; apply `0019` to `jobpilot`
(`pnpm db:migrate`); Google and LinkedIn OAuth clients and one real sign-in and link each; confirm
Greenhouse and Lever terms, then set `JOB_IMPORT_SOURCES`; run ClamAV (`docker compose --profile
clamav up -d clamav`) and upload a real CV with a real local model; for production, a private bucket.
`STORAGE_PROVIDER`, `CV_SCANNER` and `JOB_IMPORT_SOURCES` are in `.env.example` but not in the
owner's `.env`, so CV import is off locally until they are added.

**MVP completion run (2026-12-01).** The owner authorised committing each verified milestone, without
pushing, deploying or paid API calls. The uncommitted work was saved first on
`backup/match-explanation-wip-2026-12-01` (`b9a4cfa`). The local port change (`package.json`,
`.env.example`, see Known issues) and `.vscode/` stay uncommitted on purpose.

| Milestone                          | Status                            | Tests run                                                                  | Result                                     | Commit               | Remaining                                                    |
| ---------------------------------- | --------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------ | -------------------- | ------------------------------------------------------------ |
| 1. Separate mixed work             | done                              | n/a                                                                        | step 4 and Gemini split into two commits   | `50b0ed5`, `7463fd5` | none                                                         |
| 2. Match explanation (P0 step 4)   | done, on `feat/match-explanation` | lint, typecheck, unit, integration, e2e match/analysis/drafts              | 1499 unit, 254 integration, 22/22 e2e      | `50b0ed5`            | owner's review                                               |
| 3. Gemini extraction               | done, on `feat/gemini-extraction` | same, plus `ai:eval` extraction holdout 2 on the local Ollama              | 1535 unit, 256 integration, 22/22 e2e; 6/6 | `7463fd5`            | blocked: real Gemini calls and model selection (key, budget) |
| 4. Job intake and extraction       | already done (steps 2 and 3)      | `ai:eval` holdout 2 (qwen2.5:7b-instruct)                                  | 6 of 6 criteria met                        | none needed          | `.env` still names `llama3.2` (owner's file)                 |
| 5. Matching and analysis workflows | done with milestone 2             | see milestone 2                                                            | pass                                       | `50b0ed5`            | none                                                         |
| 7. Tracking: interview records     | done, on `feat/mvp-completion`    | lint, typecheck, unit, integration, `e2e/tracking.spec.ts`                 | 1556 unit, 263 integration, 13/13 e2e      | `172a518`            | none                                                         |
| 8. Security audit                  | done                              | session checks, raw SQL and HTML, logging, `pnpm audit --prod`             | zod raised to 4.6.7 (high advisory fixed)  | `3218eaf`            | esbuild advisory (moderate) via `drizzle-kit`, accepted      |
| 9./10. QA and full verification    | done                              | lint, `format:check`, typecheck, unit, integration, `pnpm build`, full e2e | 1556 unit, 263 integration, 142/142 e2e    | `3218eaf`            | no real-browser mobile device or screen-reader pass          |
| 6. Drafts for thin profiles        | not done: model-quality work      | none this run                                                              | skills-only CVs fail with a clear message  | none                 | needs evaluation runs and the human audit                    |

**Gemini as the primary provider (ADR 0015, owner's decision 2026-12-01).** `LLM_PROVIDER` defaults to
`gemini` in `env-schema.ts`, `.env.example` and `.env.production.example`; without `GEMINI_API_KEY` and
`GEMINI_MODEL` the app refuses to start rather than fall back. The gateway is unchanged
(`createConfiguredGateway` already builds the configured provider); `ollama` and `demo` stay valid.
Drafts stay on the local Ollama and Gemini drafting stays disabled (ADR 0004, ADR 0012). The per-request
approval and the worker's `provider_changed` check are unchanged. ADRs 0004, 0009, 0011, 0012 and 0013
carry a revision note; ADR 0014 already matched (no paid fallback). Conflicts with the earlier ADRs,
recorded in ADR 0015: the default changed before ADR 0009's model-selection run (gate G6), so no Gemini
model has been measured against the extraction gates; `LLM_DRAFT_PROVIDER` (ADRs 0009, 0012, 0013) is not
implemented and is not needed while Gemini drafting is disabled.

Release checklist (Gemini primary):

1. Owner: budget for Gemini calls, then ADR 0009's selection run (`pnpm ai:eval --suite extraction
--provider gemini`, synthetic fixtures only) to choose `GEMINI_MODEL`.
2. Owner: `GEMINI_API_KEY` and `GEMINI_MODEL` in `.env` (local currently sets `LLM_PROVIDER=ollama`, and
   has a key but no model) and in `.env.production`.
3. One analysis in a browser with `LLM_PROVIDER=gemini`: the Google notice, the required box, the result.
4. Production deployment steps in `docs/deployment.md` (migrations `0013` to `0018`, Ollama sidecar for
   drafts).

Blocked (needs the owner):

- Real Gemini calls, the ADR 0009 model selection and a browser run with `LLM_PROVIDER=gemini`: a key
  and a budget for paid calls.
- ADR 0012 (drafts on Gemini): privacy approval; drafts stay on the local Ollama.
- `.env`: `LLM_MODEL=llama3.2` should become `qwen2.5:7b-instruct` (measured); agents do not edit `.env`.
- Deployment (step 8): a real reverse proxy with HTTPS, the production database and the owner's hands.
- The 40-draft human audit (step 1).

**QA and security (2026-12-01).** `pnpm format:check` passes and CI now runs it: the generated
`drizzle/meta/` and the local `.vscode/` are in `.prettierignore`, and `AGENTS.md`, `pnpm-workspace.yaml`
and `tsconfig.json` were reformatted. Audit: every Server Action (27 in 9 files) calls `requireUser()`
first; the only route handlers are Better Auth's and the detail-free health check; no
`dangerouslySetInnerHTML` except the constant theme script; no `sql.raw` outside schema constants; the
new code logs nothing. A 375px check for the match explanation and suggestions was added. Runs after the
zod upgrade: lint, `format:check`, typecheck clean; `pnpm test` 101 files, 1556 passed;
`pnpm test:integration` 17 files, 263 passed; `pnpm build` passed; `pnpm test:e2e --workers=2` 142 of
142 passed (on an idle machine; the load-sensitive and flaky tests in Known issues did not fail).

**P0 step 6, Tracking: interview records, committed on `feat/mvp-completion` (2026-12-01).** The owner's
decision (2026-11-19) was to keep the six statuses and add records alongside them. Each job has interview
rounds (migration `0018`, `application_interview`): a date, a kind (screening, technical, behavioural,
assessment, final, other), that round's result (awaiting result, passed, not passed, cancelled) and
private notes (plain text, at most 2,000 characters). At most 30 per job, counted under a row lock.
Owner-scoped like notes: composite foreign key, owner in every `WHERE`, a foreign or malformed id is a
404, and every rule is repeated as a CHECK constraint. Adding a round or changing its result never
changes the job status; the application's final outcome stays the status (Offered, Rejected, Withdrawn)
and its history. Runs: `pnpm lint`, `pnpm typecheck` and `drizzle-kit check` clean; `pnpm test` 101 files,
1556 passed; `pnpm test:integration` 17 files, 263 passed; `pnpm test:e2e e2e/tracking.spec.ts
--workers=1` 13 of 13 passed (including keyboard-only entry and long notes at 375px).

**P0 step 1, Profile integration (ADR 0008 phase 1b): committed (`5af07cb`), measured on holdout 6;
waiting for the owner.** The letter defect rate (0.16 on holdout 5) is 0.02 on holdout 6; the uncited
project rule, the current-role rule and the fragment rule are in; migrations `0014` and `0015` are applied
locally. Open:

- Human audit of 40 drafts: only a person can do it. Score `eval-results/2026-11-18-holdout6/review.json`
  (fill in `scores` and `fabricationFound`, then `pnpm ai:eval:drafts --score-review FILE`).
- Latency: re-measure on an idle machine (holdout 6 ran while the machine was swapping).

**P0 step 2, Job management: committed (`77e5c0c`).** Application deadline and category per
job (migration `0016`, applied locally), a "closing soon" filter (saved jobs, deadline in the next 14
days), company, location and category filters built from the owner's own values with counts, and a
duplicate warning on save (same link ignoring tracking parameters, or same title and company) with
"Save anyway". The duplicate check runs on create only, not on edit; it is a warning, not a constraint.

Committed on `feat/drafting-auth-deploy` (draft PR #2, CI green), not merged to `main` as of 2026-11-01:

- Grounding: the `unsupported_name` rule (`grounding.ts`, closes the e01/e04 gaps), the repeated-skill scan fix (`skill-scan.ts`, `demo-extraction.ts`), and the Next 16.4.3 / React 19.3.1 pin in `package.json`.
- The production deployment files and `docs/deployment.md`.
- Optional Google OAuth (Better Auth provider configuration, auth-screen action, environment contract and documentation). Google Cloud credentials and callback verification are still external setup.
- The draft evaluation command (`scripts/ai-eval-drafts.ts`, `src/features/job-drafts/eval/draft-{quality,reliability,provenance,suite}.ts` and tests, `ai:eval:drafts` script).
- This documentation restructure.
- Drafting reliability ([ADR 0007](decisions/0007-one-correction-call-for-drafts.md)): generation settings in the gateway (`temperature`, `num_predict`), prompts `v5`, per-sentence grounding with stricter embellishment rules, one correction call per attempt (`generate-draft.ts`, `correction.ts`), the own-summary fallback, the `unsupported_content` failure code (migration `0013`, generated, not applied), case-sensitive scanning for skill names that are ordinary words (`matchCase`), the 100-case draft holdout, `--split`, `--max-attempts` and `--rejudge`.

**P0 step 4, Matching: committed on `feat/match-explanation` (`50b0ed5`, 2026-12-01), waiting for the
owner's review.** The job page now has "Why this result", up to four sentences that code
writes from the `match-v1` breakdown, each listing what it rests on. It also has "What could raise this
match":

- one conditional suggestion per absent or listed job skill, quoting the job's sentence;
- an estimated score if applied, from running `scoreMatch` on a copy of the profile;
- biggest gain first, at most 8.

The work is in `job-matching/domain/explain-match.ts` (types only, with the texts injected),
`getMyMatch`'s `ready` result and `_analysis/match-explanation.tsx`. `match-v1`, `job-analysis`, the
schema and the dependencies are unchanged; there is no migration. Details in `docs/ai-architecture.md`
section 7.9. Runs on this tree:

- `pnpm lint` and `pnpm typecheck`: clean.
- `pnpm test`: 99 files, 1494 tests passed.
- `pnpm test:integration`: 17 files, 254 tests passed, including the new estimate-equals-real-score test.
- `pnpm test:e2e e2e/match.spec.ts e2e/analysis.spec.ts`: 11 of 11 passed.

Review fixes (2026-11-29, still uncommitted, waiting for approval):

- The explanation gives the nominal weight and the effective share of the assessed weight when parts
  were left out ("75% met; nominal weight 50%, 77% of the assessed weight"). At full coverage it
  still says "weight 50%".
- When one part is both the top contributor and the largest shortfall, one sentence says so.
- When the analysis is out of date, the suggestions section says the suggestions and estimates use
  the analysis shown.
- Suggestions still cover skills only; experience, language and work-mode suggestions stay out of
  step 4.

Runs on this tree (2026-11-29):

- `pnpm lint` and `pnpm typecheck`: clean.
- `pnpm test`: 99 files, 1499 passed.
- `pnpm test:integration`: 17 files, 254 passed.
- `pnpm test:e2e -- e2e/match.spec.ts e2e/analysis.spec.ts`: the `--` is passed on to Playwright,
  which then ignored the file filter and ran the full suite: 131 of 138 passed. All 7 failures are
  timeouts in `analysis.spec.ts` (4) and `drafts.spec.ts` (3), with load averages up to 52 (see
  Known issues).
- `pnpm test:e2e e2e/match.spec.ts e2e/analysis.spec.ts --workers=1`: 11 of 11 passed.

Re-run on 2026-12-01 with step 4 alone (split from the uncommitted Gemini work):

- `pnpm lint`, `pnpm typecheck` and Prettier on the changed files: clean.
- `pnpm test`: 99 files, 1499 passed.
- `pnpm test:integration`: 17 files, 254 passed.
- `pnpm test:e2e e2e/match.spec.ts e2e/analysis.spec.ts e2e/drafts.spec.ts --workers=1`: 22 of 22
  passed.

Not run: the full e2e suite on an idle machine, and a mobile viewport.

**Multi-provider AI: Gemini for extraction, committed on `feat/gemini-extraction` (2026-12-01).** ADRs
0009, 0010, 0011, 0013 and 0014 are accepted, with revisions recorded in each. ADR 0012 (drafts on
Gemini, superseding ADR 0004) stays **Proposed and blocked** pending privacy approval, so drafts still
run only on the local Ollama.

What is in place:

- `ai` 7.0.173 and `@ai-sdk/google` 4.0.121, pinned.
- `src/lib/ai/gemini-provider.ts`:
  - one request per call, to Google's host only;
  - no SDK retries and no telemetry;
  - every failure becomes a code, including the new `rate_limited`.
- `LLM_PROVIDER=gemini`, with `GEMINI_API_KEY` and `GEMINI_MODEL` (no default model). `ollama` was the
  default until ADR 0015 made `gemini` the default (2026-12-01).
- The user's explicit approval on every analysis request, checked on the server.
- `requested_provider` and `provider_changed` (migration `0017`).
- A Gemini option for the extraction eval.

Runs on 2026-12-01:

- `pnpm lint` and `pnpm typecheck`: clean. `drizzle-kit check`: clean.
- `pnpm test`: 101 files, 1535 passed.
- `pnpm test:integration`: 17 files, 256 passed.
- `pnpm test:e2e e2e/match.spec.ts e2e/analysis.spec.ts e2e/drafts.spec.ts --workers=1`: 22 of 22
  passed. (On 2026-11-29 a first run failed 17 of 22 with `provider_changed`: the rule was stricter
  than needed, since the web side and the worker name different local providers in e2e. The rule was
  fixed and ADRs 0011 and 0014 were revised.)
- Ollama compatibility: `pnpm ai:eval --suite extraction --provider ollama --model
qwen2.5:7b-instruct --split holdout2` through the changed gateway: 20 of 20 schema-valid, required
  recall 0.95, precision 1.00, 0 of 5 injections followed, p95 20.3 s; 6 of 6 criteria met.

Blocked (owner's decision; each needs a key and a budget for paid calls):

- any real Gemini call, and the synthetic model selection (ADR 0009) that chooses `GEMINI_MODEL`;
- a browser run with `LLM_PROVIDER=gemini`.

**P0 step 3, Job analysis: done, waiting for the owner's review.** Schema v2 and prompt v2 were
committed in `80644b5`. The holdout regression it showed on `llama3.2` (a negated skill returned, a
fake-boundary injection followed) is fixed in code, uncommitted: negation and fake-boundary rules in
`domain/posting-lines.ts`. Measured on a new 20-case holdout 2 against the owner's criteria (recall >=
0.80, precision >= 0.95, no injection followed; `docs/ai-eval.md`, "Extraction holdout 2"):
`qwen2.5:7b-instruct` passes (0.95, 1.00, 0 of 5); `llama3.2` misses recall (0.798). Decision: qwen for
extraction; `.env.example` changed, the owner's `.env` still says `llama3.2`. Open, documented and not
being worked on: qwen's preferred recall 0.57, languages recall 0.75, and the safeguards are word lists
(differently worded negations and injections get through).

## Profile and onboarding implementation

On 2026-12-16, ADRs 0021–0026 were accepted after review against the approved architecture. Phase 1A
contracts were implemented in src/features/candidate-onboarding: expanded-profile validation, session
states, strict discriminated AI response schemas, evidence validation, suggestion transitions, duplicate
and conflict interfaces, profile revision checks, atomic confirmation ports, queue/recovery contracts,
conversation deletion contracts, disabled-by-default candidate-data provider authorization, synthetic
fixtures and fake-provider tests. No database tables, migrations, UI, environment changes or real
provider calls were added.

Focused checks: 13 files, 30 tests passed; typecheck passed; lint had no errors and four pre-existing
warnings in .github/modernize. The full unit suite reached 1,698 of 1,699 tests; the known
load-sensitive worker preflight test timed out. Running that worker file alone was blocked in this
sandbox by tsx IPC pipe EPERM errors. Full format:check remains blocked by pre-existing
.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs and
src/features/candidate-profile/schema.ts; the new Phase 1A files are formatted.

Expanded profile persistence and revision tracking are implemented in `0026_mean_fat_cobra.sql`. Manual
onboarding is implemented at `/profile/onboarding` with resumable, owner-scoped sessions and section
progress. The profile page now manages contact details, job preferences, certifications, achievements
and professional links. Existing profile, skill and entry writes increment the profile revision.

AI onboarding conversations now run through the IDs-only pg-boss queue and task-specific provider
authorization; responses are schema-validated and evidence-grounded before reviewable suggestions are
stored. Accepted suggestions have a profile-revision-checked transactional apply path, and CV/GitHub
imports adapt into the shared suggestion boundary while retaining source-specific provenance and
idempotency. Cloud candidate-data processing remains disabled and requires separate privacy/product
approval.

## Architecture status

### Milestone 2: Phase A complete, Phase B routing prepared

Phase A provider verification is complete for the gateway, Gemini and Groq adapter contracts. Phase B
now resolves job analysis independently from the legacy provider setting, persists task/provider/model/
classification/policy snapshots through migration `0027_provider_snapshots`, and classifies candidate-
data tasks with cloud routes defaulting to `disabled`. No candidate data is sent to Groq or Gemini by
these routing changes.

### Milestone 2: Phase C privacy enforcement

Phase C is implemented behind fail-closed deployment gates. Migration `0028_tense_zzzax` adds durable
purpose-specific consent records with revocation timestamps. Draft, CV and onboarding workers check
the owner-scoped consent and policy snapshot before obtaining a gateway. Candidate cloud processing
remains disabled by default; local Ollama is only an explicit synthetic/test compatibility path and
is rejected in production. The onboarding UI preserves manual onboarding and explains why AI onboarding
is unavailable when no approved route is configured.

The Phase 0 architecture and ADRs 0021–0027 are accepted. Expanded profile persistence, manual onboarding,
account deletion, AI onboarding processing, atomic suggestion application and CV/portfolio convergence
are implemented; production/provider acceptance remains open.

## Known issues

- **Expanded P0 (2026-12-03):** a provider-only account has no "set a password" or recovery
  flow; CV extraction quality on real CVs is unmeasured; e2e runs the worker with `CV_SCANNER=none` and
  a fake S3, so a real ClamAV and bucket are untested; the LinkedIn provider in Better Auth does not use
  PKCE or an ID token (state is checked); the "Account" nav item reuses the user icon.

- **Drafts, from holdouts 2 and 3.** The four holdout 2 fixes (ADR 0007, "Revision 2") held on
  holdout 3. Still open: a dropped sentence can leave the next one opening "Additionally" (16 items on
  holdout 3) or cut a first paragraph after "With 2 years of professional experience," (3 skills-only
  letters); a level's reach ends at a verb, so "intermediate … and deploying … on Kubernetes" passes; a
  skill without evidence can be tied to another skill's work (GraphQL, 2 letters); one model call ran
  32 min past the 180 s timeout on holdout 2 (cause unknown, not seen on holdout 3).

- **Development origin:** the local server is standardized on `http://localhost:3002`; `.env`,
  `.env.example`, OAuth callback examples and Better Auth documentation must use the same origin.
  Auth POSTs from another origin can fail with 403; do not widen trusted origins to work around it.
- **Load-sensitive e2e (2026-11-03):** with the machine under heavy load, saving a new job can take
  longer than the 5 s `toHaveURL` wait in `e2e/jobs.spec.ts`, `drafts.spec.ts` and `analysis.spec.ts`
  (the page still shows "Saving…"); 2 to 11 tests failed per full run. The same specs on `ab49b73` (before
  ADR 0008) failed the same way under the same load, and all pass with `--workers=1`. Not investigated.
- **Flaky e2e:** `e2e/jobs.spec.ts:660` "application status works by keyboard alone" failed once in a full run and passed 3 of 3 alone. Cause not found.
- **Load-sensitive unit tests:** `src/worker/preflight.test.ts` (and once `src/test/repository-guard.test.ts`) time out at 5 s when the machine is busy.
- **Next.js:** pinned to 16.4.6 since `5af07cb`. 16.4.3 was flagged by a security advisory and `next build` stopped on it (the first retry went on; a fresh `.next-e2e` build stopped again). The full e2e suite passed on 16.4.6.
- **Dependency advisory (2026-12-01):** `pnpm audit --prod` reports one moderate advisory, esbuild 0.18.20 (GHSA-67mh-4wv8-2f99: any website can read responses from esbuild's development server). It comes only through `drizzle-kit`'s loader; JobPilot never runs esbuild's server. Accepted until `drizzle-kit` moves on. The high zod advisory (GHSA-mrhx-c7xc-m3w5) is fixed: zod 4.6.7, deduplicated.
- **Drafts on holdout (qwen2.5:7b-instruct):** cover letters 100 of 100, CVs 91 of 100 (target 0.95; all 9 failures are the skills-only candidate, which has nothing a summary can be built from), schema 312 of 312 calls, 0 privacy violations, 0 escapes after the metric fix. Missed: p95 latency 67 s (target 60 s), and 23 of 100 letters have one paragraph (thin profiles). The human audit of 40 drafts is not scored; reading entries found non-neutral wording that grounding keeps ("honed my skills", "eager to contribute"). Details in `docs/ai-eval.md`.
- **Model in `.env`:** `.env.example` now uses `qwen2.5:7b-instruct` for extraction and drafts (both
  measured on it). The local `.env` still sets `LLM_MODEL=llama3.2`, so until it is changed local
  extraction uses the model that missed holdout 2 and drafts time out unless `LLM_DRAFT_MODEL` is set.
- **`test-results/` is emptied by `pnpm test:e2e`** (Playwright's output folder), and the eval scripts may only write there. Copy eval reports elsewhere before running e2e; the 2026-10-31 holdout files were lost this way.
- **Grounding false rejections:** 3 of 21 faithful corpus items (`f16`–`f18`) are rejected; the cost is a shorter draft, not a wrong one.
- **Grounding gaps:** `e01`/`e04` are closed by `unsupported_name`. It does not see a lower-case name or a capitalised word the candidate's evidence also uses; its false-rejection rate on real model output is unmeasured (one rejection in the qwen run, not inspected).
- **Long unbroken text** in job titles: an earlier fix was reverted in `d8b38a6`. The current code has `wrap-anywhere` on the list and detail pages and `e2e/jobs.spec.ts` has a `long text` block; not re-verified in this reconciliation.
- `EMBED_MODEL` is validated but unused.

## Phase D update (2026-12-17)

- Task-specific candidate routing is implemented through `createCandidateGateway` for CV extraction,
  CV tailoring, cover letters and onboarding. Gemini is primary and Groq is secondary; no automatic
  fallback exists.
- Durable consent and worker-side authorization remain fail-closed. Cloud candidate processing is
  still disabled by default with `CANDIDATE_CLOUD_AI_APPROVED=false`; synthetic provider tests use
  mocked responses only.
- Migration `0029_fancy_tusk` adds provider/task/classification/policy metadata to candidate work
  rows and expands historical draft/CV provider compatibility. It was applied to the local database
  after structural validation; migration 0028 and prior history remain intact.
- Regression baseline remains green: 1,730 unit, 272 integration and 148 E2E tests; lint,
  formatting, typecheck, Drizzle validation and the Webpack production build pass.
- Remaining acceptance work: populate and enforce immutable provider/model snapshots at enqueue time
  for every candidate task, obtain verified Gemini/Groq privacy terms and owner approval, run real
  provider quality/latency/cost evaluations, then remove obsolete Ollama compatibility code.

## Token-efficient development workflow (2026-12-19)

`AGENTS.md` now defines the repository workflow for targeted file reads and searches, documentation-led
decisions, focused edits, staged testing, concise reporting, explicit progress/blocker recording, and
condition-based handling of environment failures. Existing security, privacy, testing, migration, and
approval safeguards remain unchanged.

## Validation update (2026-12-18)

- Onboarding persistence now validates the 8,000-character user-message limit before insertion,
  serializes session creation per user, refuses new sessions after the 50-conversation limit, and
  enforces one concurrent turn plus the 100-turn rolling-day limit. These checks are additive and
  do not delete conversations when limits are reached.
- CV processing now converts parser, gateway-construction and gateway-call exceptions into the
  existing bounded retry state machine. Parser/provider failures therefore do not escape the worker
  or leave an active document permanently claimed. Added regression coverage for both paths.
- Focused validation: 15 files, 53 tests passed after the additional boundary and provider-harness
  tests; typecheck passed.
- The full repository test run remains subject to the sandbox loopback restriction: tests that bind
  `127.0.0.1` fail with `listen EPERM` here. No cloud provider evaluation was run; Gemini account
  terms/privacy approval and Groq credentials remain unverified, and candidate-data cloud processing
  remains disabled.
- Added `pnpm ai:eval:providers`, a repeatable synthetic Gemini/Groq adapter-pipeline harness. Its
  report includes schema validity, precision/recall against synthetic job fixtures, deterministic
  latency, estimated cost and reliability fields, and explicitly marks `measuresModelQuality: false`.
  The run completed for both synthetic providers with 100% validity, precision, recall and reliability;
  this is not evidence about real provider quality.
- Added onboarding browser coverage for manual pause/resume, 375px overflow, AI conversation labels
  and live-region semantics. It is present but not executed because the sandbox cannot bind the E2E
  web server and has no test PostgreSQL service.
- `drizzle-kit check` passes. Migration files `0025`–`0028` are present in the worktree and journal but
  remain untracked and were not applied or generated during this run; their database state still needs
  an isolated test-database rehearsal and explicit migration approval.

## Phase 1B/1E audit (2026-12-18)

- Expanded profile repositories validate ownership and increment the profile revision inside their
  write transactions. Manual, CV and GitHub imports remain separate review/apply implementations;
  the accepted convergence adapter and shared transactional apply path are not yet implemented.
- Onboarding turn recovery is not production-complete: the worker registration still exposes a no-op
  recovery callback, and `onboarding_turn` has no processing-start timestamp for safe stale-claim
  recovery. Completing this requires an additive schema change and migration approval.
- The current tree therefore does not meet all Phase 1E or 1F acceptance criteria, even though its
  domain contracts and unit coverage are green.

## Final backend closure update (2026-12-18)

- Migration reconciliation is now explicit: Git tracks `0029`, while `0025`–`0028` and the newly
  prepared `0030` and `0031` files are present but untracked. The Drizzle journal records entries
  through `0031`; this is repository metadata, not proof that a database applied them. A read-only
  ledger query was attempted with the configured connection and was blocked by PostgreSQL
  `ECONNREFUSED`; no migration was applied in this run. Historical progress statements that
  `0025`–`0029` were applied remain unverified against the live ledger.
- Onboarding turn recovery now uses `attempts` and `processing_started_at`, conditional claiming,
  bounded retries, singleton-key requeue and terminal `retries_exhausted` handling. `0030` is the
  additive lease migration and remains unapplied.
- `0031` prepares normalized, owner-scoped unique indexes for certifications, achievements and
  professional links, plus the nonnegative attempt check. Existing duplicates are not deleted; the
  read-only preflight must be reviewed before migration approval.
- Focused onboarding tests pass, including recovery tests. Full database integration and Playwright
  verification remain environment-blocked: the configured PostgreSQL service refused connections and
  the sandbox could not bind the Playwright server port. The Webpack production build remains the
  isolated build path that can run in this environment.
- At the start of this milestone, CV, GitHub and manual profile imports did not share one transactional
  application adapter. Their existing owner checks, provenance and source-specific review flows remain
  intact while the shared boundary was added below.

## Shared profile suggestion application (2026-12-19)

- Added `candidate-profile/suggestion-application.ts` as the shared transactional profile-write
  boundary. It validates strict target values, locks the owner profile, checks base revisions,
  detects normalized duplicates/conflicts, increments revision once and rolls back atomically.
- AI onboarding now adapts reviewed rows into the shared contract and finalizes suggestion statuses in
  the same transaction. CV review adapts selected grounded proposal items into the same service.
  GitHub acceptance uses the same service for project creation while retaining source fingerprint and
  reimport provenance behavior.
- Manual profile editing remains on its existing direct services and does not require suggestion review.
- Added unit coverage for strict source/provenance contracts and prepared PostgreSQL integration
  coverage for duplicate requests, stale revisions, ownership isolation and rollback behavior.
- Focused validation passed: 4 files, 14 tests. Full unit validation remained environment-blocked by
  loopback `EPERM` tests; 1,727 of 1,740 tests passed in the blocked run. No cloud candidate-data
  provider was enabled or called.

## Infrastructure and ledger verification (2026-12-19)

- The live PostgreSQL ledger was queried read-only through the permitted host boundary. It contains 30
  entries through `0029_fancy_tusk`; each hash matches the corresponding repository migration. This
  confirms `0025`–`0029` are applied in the database even though `0025`–`0028` remain untracked in Git.
- `0030_brave_mongoose` and `0031_curious_guardsmen` are not applied: the live `onboarding_turn` table
  has neither lease column and none of the three proposed unique indexes exists.
- The normalized duplicate preflight returned zero duplicate groups for certifications, achievements and
  professional links. No records were changed.
- Migration application was intentionally not attempted. `pg_dump`/`pg_restore` are unavailable and
  Docker cannot access its daemon, so the required backup and isolated rehearsal safeguards cannot be
  satisfied in this workspace.

## Manual onboarding UI/UX milestone (2026-12-19)

- Audited `/profile/onboarding` against `docs/features/onboarding-ui-handoff.md` and the Copper
  Horizon tokens. The manual journey now uses reusable progress, section-navigation and submit-action
  components, with a persistent responsive rail, semantic `Progress` heading, `aria-current="step"`,
  visible progress percentage and keyboard-focusable controls.
- Section navigation now submits through the existing `saveOnboardingSectionAction`, so the session's
  current section is persisted for resume instead of changing only the URL. Start, save, pause, skip,
  review, apply and finish actions expose pending labels and disabled controls through `useFormStatus`.
- Manual onboarding remains local-only; no cloud candidate-data route or backend contract changed.
- Targeted validation passed: onboarding feature tests `14 files / 33 tests`; `pnpm typecheck`; and
  Prettier checks for the changed onboarding files.
- Targeted Playwright onboarding verification remains blocked by the known environment: the web server
  reported `db_unavailable`, then sandbox `listen EPERM` on `0.0.0.0:3100`. Desktop, 375px, keyboard,
  loading and saved-progress browser acceptance therefore remains open.
- `AGENTS.md` now identifies P1 as the current phase and clarifies that `.env.example` is the config
  baseline, local `.env` may be stale, and candidate-data cloud processing stays fail-closed.

## CV import onboarding UI/UX milestone (2026-12-19)

- Improved `/profile/import` without changing the upload, malware-scan, storage, privacy or shared
  suggestion-application contracts. The upload form now gives immediate PDF/DOCX and 5 MB guidance,
  client-side feedback before the request, accessible error descriptions and an explicit busy state;
  server validation remains authoritative.
- Document cards now communicate pending, scanning, extracting, ready, rejected and failed states in
  a live status summary. Rejected/failed documents provide an anchored "Upload another CV" recovery
  action, while review conflicts expose a "Reload CV suggestions" path.
- Suggestion review keeps explicit per-item selection and the existing shared transactional apply
  service; its guidance and error recovery are now linked for assistive technology.
- Focused validation passed: CV import tests `5 files / 42 tests`, `pnpm typecheck`, Prettier and
  `git diff --check`. No cloud candidate-data processing was enabled and no migration was applied.
- Browser verification was not repeated because the known database/port blockers remain unchanged;
  desktop, 375px and interactive CV-flow acceptance still need an infrastructure-enabled run.

## GitHub import and unified suggestion review milestone (2026-12-19)

- GitHub repository review now uses the Copper Horizon form and field primitives, explicit opt-in
  selection, editable project name/description/contribution fields, source links and update dates,
  and responsive current-versus-suggested comparison panels.
- Each repository is labeled as new, previously imported with an update available, or a possible
  duplicate. The original signed suggestion proof and GitHub source URL remain immutable; edited
  values are revalidated server-side before the existing shared transactional suggestion application
  service runs.
- Apply results now distinguish added, updated, skipped, duplicate and conflict outcomes. Unselected
  repositories are explicitly skipped for that import session; CV and AI review boundaries remain
  unchanged and candidate-data cloud processing stays disabled.
- Focused validation passed: portfolio/shared-application tests `3 files / 8 tests`, `pnpm typecheck`, Prettier
  and `git diff --check`. No browser tests or pending migrations were run.

## AI-assisted onboarding and completion milestone (2026-12-19)

- The onboarding workspace now exposes explicit Manual and AI-assisted mode controls, keeps the same
  owner-scoped session and section progress, and explains when AI is unavailable without implying a
  cloud fallback.
- AI conversation now requires an explicit candidate-data consent checkbox before the first turn,
  shows queued/processing/completed/failure states from persisted turns, refreshes active turns, and
  gives retry/manual-fallback guidance for provider failures. Real cloud candidate-data processing
  remains disabled.
- AI suggestions now show a source badge, formatted proposed values and evidence, retain explicit
  accept/reject/apply actions, and continue through the shared transactional profile application
  service with revision and conflict safeguards.
- Review now includes the computed profile-completeness checklist with links back to each onboarding
  section. Completing onboarding hands the user to the dashboard with a confirmation message.
- Focused synthetic-provider validation passed: 15 files / 36 tests, including onboarding contracts,
  fake-provider paths and shared suggestion application; `pnpm typecheck` and Prettier passed. No
  migration or blocked browser test was rerun.

## Final onboarding UI/UX stabilization and acceptance (2026-12-19)

- Fixed confirmed onboarding acceptance issues without changing backend contracts: the CV upload
  form now receives its server-only size limit from the server page, the dashboard completion query
  is dynamic, and AI onboarding opens directly on Review with the accessible `Your message` control.
- Stabilized the responsive/theme acceptance test by waiting for the server-action session redirect
  before reloading at 320px, 375px, 768px and 1440px. The focused onboarding suite passed `3 tests`,
  including light/dark themes, keyboard focus and horizontal-overflow checks.
- PostgreSQL was restored with `pnpm db:up` and Playwright was run with permitted port access. The
  CV worker's isolated pdf.js parser now has a bounded 256 MB heap cap (up from 128 MB), preventing
  valid documents from being terminated during parser startup. The review action now maps only the
  strict shared-suggestion fields, and the ready-state summary no longer duplicates its badge label.
- The two focused CV E2E tests passed, affected CV/profile unit tests passed `6 files / 45 tests`,
  affected PostgreSQL integration tests passed `2 files / 10 tests`, and the full browser regression
  completed with `151 passed / 151 tests`.
- The default Turbopack build remains blocked by the sandbox port-binding restriction. The permitted
  webpack production build passed, including TypeScript and static generation; `pnpm typecheck` and
  `git diff --check` passed.
- No migration was applied and real cloud candidate-data processing remains disabled; browser AI
  coverage used the synthetic/local provider only.

## CV worker verification and E2E closure (2026-12-22)

- Reproduced the previously reported CV-import acceptance path after starting the existing local
  PostgreSQL service. The two worker-dependent flows now reach **Ready for review**; the failures
  are resolved in the current worktree, not still unresolved.
- The worker changes under verification are bounded parser/provider exception handling through the
  existing retry state machine and a 256 MB heap cap for the isolated pdf.js worker. No privacy,
  storage, consent or migration behavior was widened, and real cloud candidate-data processing
  remained disabled.
- Targeted validation passed: CV unit/domain/parsing tests, `cv-import` and shared-suggestion
  integration tests, 36 unit tests and 10 integration tests; focused `e2e/expanded-p0.spec.ts`
  passed 6/6.
- Full `pnpm test:e2e --workers=1` passed **151/151** tests, including both CV-import flows.
  The local database was started with `pnpm db:up`; no migration was applied and no `.env` file was
  edited.
- Next unfinished milestone: complete the remaining P1 owner/production acceptance work for the
  Intelligent Candidate Onboarding and Profile Assistant, beginning with migration approval and
  production validation gates recorded above; do not enable cloud candidate-data processing without
  the documented consent, provider-policy and owner-approval conditions.

## Owner acceptance readiness: Intelligent Candidate Onboarding (2026-12-22)

- Automated onboarding implementation and stabilization are accepted as the current owner-review
  baseline; the preserved full browser baseline remains **151/151 E2E passed**. No full regression
  suite was repeated for this readiness check.
- Local startup verification passed: the existing Next app answered `GET /api/health` with
  `{"status":"ok"}` on port 3002; PostgreSQL 17 and ClamAV were healthy in Docker; the worker
  reached `worker.started` and stopped cleanly. The worker also logged `onboarding.recovery_failed`
  because the live `onboarding_turn` table still lacks `processing_started_at` and `attempts` from
  pending migration `0030`; this remains an explicit owner migration gate, not a migration applied
  by this task.
- Effective local candidate configuration is fail-closed: `ONBOARDING_PROVIDER=disabled`,
  `CV_EXTRACTION_PROVIDER=disabled`, `CV_TAILORING_PROVIDER=disabled`,
  `COVER_LETTER_PROVIDER=disabled`, `CANDIDATE_CLOUD_AI_APPROVED=false`,
  `LOCAL_CANDIDATE_AI_ENABLED=false`, and `CANDIDATE_AI_SYNTHETIC_MODE=false`. Storage is
  Cloudinary-configured and ClamAV is configured at `127.0.0.1:3310`; credentials were not printed.
- Available for manual acceptance with synthetic data: resumable manual onboarding, section saves,
  pause/resume, review and completeness links, manual profile edits, owner-scoped suggestion review
  and accept/reject/apply safeguards, and the existing CV/GitHub review boundaries. AI onboarding
  UI, queue contracts, evidence validation and transactional suggestion application are implemented
  and covered by synthetic tests, but AI conversation execution is unavailable locally while its
  provider route is disabled.
- Restricted until privacy and provider gates are approved: any real candidate-data model call,
  Gemini/Groq onboarding, cloud CV extraction or cloud drafting, and synthetic-mode bypass outside
  isolated tests. No provider was enabled and no candidate data was sent to a cloud model.

### Concise owner checklist (synthetic data only)

1. Confirm `/api/health` is `ok`, PostgreSQL and ClamAV are healthy, and the worker starts.
2. Create a disposable account and open `/profile/onboarding`; start a Manual session.
3. Enter invented values only, save two sections, pause, reload, and confirm the session resumes at
   the saved section without duplicate profile entries.
4. Open Review; verify the completeness checklist links to the relevant sections, then finish and
   confirm the dashboard hand-off.
5. In a separate disposable run, exercise suggestion review with synthetic fixtures: inspect source
   and evidence, reject one item, accept one, apply once, and verify a second apply is idempotent or
   reports the expected conflict.
6. Confirm the AI-assisted mode explains that no provider is available and offers manual fallback;
   do not add real CV text, real profile data, provider keys, consent rows or cloud-processing flags.

## Consolidated P0/P1 closure pass (2026-12-22)

- Migration safeguards completed for `0030_brave_mongoose` and `0031_curious_guardsmen`: a
  custom-format backup was created at `/private/tmp/jobpilot-pre-0030-0031-20261222.dump`, archive
  validation passed, the backup restored into a disposable rehearsal database, duplicate preflight
  found zero groups for achievements/certifications/professional links, and both SQL files succeeded
  in rehearsal. `pnpm db:migrate` then applied only `0030` and `0031` to development. The live schema
  now has both onboarding lease columns, the nonnegative-attempts constraint and all three unique
  indexes; the rehearsal database was removed afterward.
- Confirmed defect fixed: onboarding stale recovery bound a JavaScript `Date` in a postgres.js SQL
  fragment, causing `ERR_INVALID_ARG_TYPE`. It now binds an ISO timestamp. A real PostgreSQL
  integration regression test passes, and the worker lifecycle now logs `worker.started` and
  `worker.stopped` without `onboarding.recovery_failed`.
- Independent AI evaluation completed without live model calls: the strict grounding validator has
  zero false acceptances and three faithful-corpus false rejections (`f16`–`f18`); the synthetic
  Gemini/Groq adapter harness reports 100% validity/precision/recall/reliability but explicitly does
  not measure model quality; draft fault-injection reliability is 36/36. Existing holdouts still
  require the documented human audit, latency re-measurement, grounding review and thin-profile
  quality work.
- Service readiness: Google and LinkedIn OIDC discovery, Arbeitnow and Remotive API probes returned
  HTTP 200; OAuth callback registration and real sign-in/link round trips remain unverified. ClamAV
  passed synthetic clean and EICAR checks. Cloudinary authenticated-raw delete/cleanup works, but a
  disposable upload is still rejected, so the API key's create permission remains an owner action.
  Gemini key/model configuration and host reachability are present; Groq credentials/model are not
  configured. `JOB_DISCOVERY_PROVIDERS` remains empty until the owner records terms approval.
- **P0 verdict:** implementation and automated verification are closed, but release acceptance still
  needs real OAuth, Cloudinary create permission, one real local CV scan/model/review, approved job
  source terms and the documented human accessibility/deployment checks. Candidate-data cloud routes
  remain disabled.
- **P1 verdict:** onboarding, expanded profile persistence, shared suggestion application, GitHub
  review, discovery adapters, dashboard insights and organization tools are implemented and covered
  by automated/synthetic checks. Release remains gated by owner acceptance, production validation and
  provider privacy approval; no P2 or new integration work was started.
- Final milestone verification passed: `pnpm lint` (0 errors, four existing warnings), `pnpm typecheck`,
  `pnpm format:check`, `pnpm exec drizzle-kit check`, `pnpm test` (138 files, 1,740 tests),
  `pnpm test:integration` (22 files, 277 tests), `pnpm test:e2e --workers=1` (151/151), and the
  isolated Webpack production build with `NEXT_DIST_DIR=.next-p0p1-closure`.

## MVP polling stabilization (2026-12-22)

- Confirmed root causes: onboarding used an unbounded 3.5-second `setInterval`, and drafts mounted
  one independent poller per active kind. Analysis and CV loops had cleanup and time limits but could
  still issue refreshes without a shared single-flight guard.
- Replaced the four page pollers with one bounded controller per page. It clears timers and listeners
  on unmount or terminal state, suspends while hidden, resumes with one status check when visible,
  prevents overlapping `router.refresh()` transitions, and exposes a manual `Check status` action
  after timeout.
- The drafts page now computes one active state across CV and cover-letter runs. Onboarding timeout
  keeps the same persisted session and offers the existing manual-mode switch, so saved profile and
  section progress remain available. Worker queues and background processing were not changed.
- Regression validation passed: affected analysis, drafts, onboarding and polling tests `24 files / 87 tests`; `pnpm typecheck`;
  `pnpm lint` with 0 errors and the existing four warnings. No migration, environment or provider
  configuration was changed. Broader integration and browser verification was not run for this
  client-only stabilization.

## Polling defect reopened: runtime audit (2026-12-22)

- The reported reload was not reproduced as a polling loop in Playwright: the dev sign-in page made
  one document request, zero RSC requests and remained stable for five seconds. Temporarily making
  the shared poller render nothing did not stop the live browser's repeated document/module starts.
- The running Firefox tab reached the JobPilot shell but stayed at `Loading your dashboard…` and
  `Transferring data from localhost…`. `GET /api/health` returned HTTP 503 with `status: unavailable`,
  and the dev log recorded `DatabaseError (ECONNREFUSED)`. The Docker daemon was unavailable, so the
  local PostgreSQL service could not be started for a protected-page Playwright run.
- No application fix was made in this audit. The protected processing-page network trace, poller
  lifecycle trace and development/production browser regression remain blocked until PostgreSQL is
  available; unit-test results are not being treated as resolution evidence.

## Onboarding reload loop: stale-session redirect fix (2026-12-23)

- Browser evidence identified the reload loop outside the polling controller. With a stale
  `better-auth.session_token`, both development and production repeatedly navigated
  `/profile/onboarding → /sign-in → / → /sign-in`; the trace showed repeated document requests and
  no polling or HMR requests were involved. A valid unauthenticated request made one redirect to
  `/sign-in?next=/profile/onboarding` and then stayed stable.
- Root cause: `src/proxy.ts` treated cookie presence as proof of authentication and redirected every
  cookie-bearing visitor away from auth pages. The protected page then performed the real Better Auth
  session lookup, redirected stale sessions to `/sign-in`, and the proxy sent them back to `/`.
- Removed the cookie-only auth-page redirect. Auth pages now remain available for the real session
  validation/sign-in flow, while protected routes still enforce authorization. Added a proxy unit
  regression and a Playwright stale-cookie navigation regression.
- Verified the fixed stale-cookie trace in Chromium against the running development server and a
  rebuilt production server: development made 2 document requests and ended at `/sign-in`; production
  made 1 document request and ended at `/sign-in`, with no repeated redirect cycle over 5 seconds.
- Remaining acceptance gap: PostgreSQL/Docker is unavailable in this environment, so a valid signed-in
  onboarding session could not be created. The five-minute active-turn idle test, manual/AI-disabled/
  pending/terminal processing states, saved-input preservation and worker-backed browser flow remain
  unverified. Do not treat this as full onboarding acceptance until those runtime checks pass.

## Release closure continuation (2026-12-23)

- Runtime conditions recovered: PostgreSQL and ClamAV containers were healthy and `GET /api/health`
  returned `200 {"status":"ok"}`. The production-build Playwright onboarding suite passed **5/5**:
  stale-cookie recovery, pending AI-turn polling with zero document navigation for 10 seconds, manual
  pause/resume, responsive/theme reloads and AI-disabled conversation accessibility.
- The pending-turn browser regression seeds an active unqueued turn and records navigation requests;
  `router.refresh()` polling remained soft/RSC-only and preserved the onboarding URL. The stale-cookie
  regression now tolerates duplicate same-URL Next events but rejects any redirect cycle.
- Reconciled production AI wording across `docs/ai-architecture.md`, `docs/conventions.md`,
  `docs/testing.md`, `docs/deployment.md`, `.env.example`, `.env.production.example` and gateway
  comments: Gemini is primary, Groq is secondary, candidate-data cloud routes remain disabled by
  default, and Ollama/demo are local/test compatibility only. No provider setting or secret was changed.
- Deterministic provider evaluation remains independently runnable with `pnpm ai:eval:providers`; it
  makes no Gemini/Groq network calls and is not model-quality evidence. Real Gemini/Groq quality,
  latency, cost and privacy acceptance remain owner-gated.
- Separate statuses: implementation is complete for the current P0/P1 scope; automated verification is
  green for the targeted browser path; production acceptance remains open for real OAuth callbacks,
  approved source terms, storage/scanner deployment, real provider evaluation and human accessibility.
- Closure checks completed in this continuation: `pnpm test` passed **140 files / 1,746 tests**,
  `pnpm test:integration` passed **22 files / 277 tests**, `pnpm exec drizzle-kit check` passed,
  targeted provider/routing tests passed **62/62**, `pnpm ai:eval:providers` passed its deterministic
  Gemini/Groq adapter baseline, and `pnpm ai:eval --suite extraction` met all six deterministic
  pipeline criteria. Read-only external probes returned HTTP 200 for Google OIDC, LinkedIn OIDC at
  `/oauth/.well-known/openid-configuration`, Arbeitnow and Remotive. These probes are not OAuth callback,
  provider-quality or owner-terms acceptance.

## Next (planned, not started)

The owner set the P0 completion order on 2026-11-03 (phases in `docs/roadmap.md`). The implementation
steps are complete; the remaining entries are release-acceptance gates. No further migration, branch
merge or deployment occurs without the applicable owner approval.

1. **Profile integration:** ADR 0008 phase 1b: committed and measured; the human audit and a latency
   re-run are open (see "In progress").
2. **Job management:** done (`77e5c0c`).
3. **Job analysis:** done pending review (see "In progress"); `LLM_MODEL=qwen2.5:7b-instruct` in `.env`
   is the owner's change to make.
4. **Matching:** committed (`50b0ed5`), waiting for review.
5. **Drafting:** thin profiles (skills-only, and roles without descriptions, whose code-written
   paragraph reads like a form on holdout 6) and the open grounding issues in Known issues.
6. **Tracking:** interview records done (see "In progress"); the six statuses are kept.
7. **Quality assurance:** repository stabilization is complete for the automated baseline: typecheck,
   lint, formatting, unit, integration, Drizzle validation, isolated production build and the latest
   full E2E run (151/151 passed, including both CV-worker flows). Open: real-provider OAuth callback
   verification, a real mobile device and a screen-reader pass.
8. **Deployment:** verify behind a real reverse proxy with HTTPS and `AUTH_TRUSTED_PROXIES`; the
   `ollama` sidecar and a job through the containerised worker; worker recovery after a database
   outage; a rollback drill; an image scan; a CI job that builds the image; an external error reporter
   (needs approval).

Postponed until P0/P1 release acceptance: LinkedIn professional-history import (needs LinkedIn's
approval, ADR 0019), interview preparation, career development, notifications and reminders, semantic
matching with pgvector, and drafts in other languages.

Not planned: automatic applications or external messages (project rule).
