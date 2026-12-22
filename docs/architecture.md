# Architecture

How the code is organised today: modules, allowed imports, the main data flows and where shared code
lives. What is built or planned is in `docs/progress.md`; patterns for writing code are in
`docs/conventions.md`; the reasons behind the big choices are in `docs/decisions/`. When this file and
the code disagree, the code is right and this file is a bug.

## Shape

One Next.js package (App Router, Cache Components), one PostgreSQL database, and one extra process: the
pg-boss worker (`pnpm worker`). No monorepo, no separate services ([ADR 0003](decisions/0003-single-package.md)).
Ollama runs separately on the same machine.

```text
src/app/            routes, layouts, Server Actions, route-private UI (_analysis/, _drafts/)
src/components/     shared UI: ui/ (primitives), layout/, navigation/, auth/
src/features/       one folder per module (below)
src/lib/            shared infrastructure (below)
src/worker/         the worker process: wires queues to feature processors
src/proxy.ts        optimistic redirect for signed-out visitors (not an authorization boundary)
src/test/           test-database guard and integration helpers
drizzle/            generated SQL migrations 0000 to 0024 (+ meta/; which are applied where: docs/progress.md)
e2e/                Playwright specs, a fake Ollama and a fake S3 bucket
scripts/            ai-eval.ts, ai-eval-drafts.ts, migrate.ts
```

## Modules

| Module                 | Layers it uses                                                                                                                                                                               | Tables                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity`             | `server.ts` only (`requireUser()`)                                                                                                                                                           | none (Better Auth tables are in `src/lib/schema.ts`)                                                                                                                |
| `candidate-profile`    | flat, plus `skills/`, `experience/`, `education/`, `projects/` (each: validation, repository, actions, form); `entries.ts` holds the shared entry use cases, `completeness.ts` the checklist | `candidate_profile`, `candidate_skill`, `candidate_experience`, `candidate_education`, `candidate_project`, `candidate_experience_skill`, `candidate_project_skill` |
| `job-intake`           | flat, plus `tracking/` (notes, interviews, dates, history) and `import/` (approved job APIs)                                                                                                 | `job_posting`, `application_note`, `application_interview`, `application_event`                                                                                     |
| `job-analysis`         | `domain/` (pure), `application/` (pure), repository, schema                                                                                                                                  | `job_analysis`                                                                                                                                                      |
| `job-matching`         | `application/` and `domain/` (pure) and a composition root                                                                                                                                   | none: the score is computed on read                                                                                                                                 |
| `job-drafts`           | `domain/`, `application/`, repository, schema, `eval/`                                                                                                                                       | `job_draft`                                                                                                                                                         |
| `cv-import`            | `domain/`, `application/` (pure), `parsing/` (bounded PDF and DOCX readers), repository, schema; `index.ts` (web) and `processing.ts` (worker) are its two composition roots                 | `cv_document`                                                                                                                                                       |
| `account-deletion`     | 14-day lifecycle repository, anonymized tombstone, scheduled purge queue and worker processor                                                                                                | `account_deletion_tombstone`, user lifecycle columns                                                                                                                |
| `candidate-onboarding` | persisted manual onboarding sessions and review contracts; AI turns remain provider-gated and suggestion application is not yet exposed in the UI                                            | `onboarding_session`, `onboarding_message`, `onboarding_turn`, `onboarding_suggestion`                                                                              |

Each module's `index.ts` is its public surface and its composition root (it imports `server-only` and
binds the real database to the use cases). `reader.ts` (`candidate-profile`, `job-intake`) is a narrow
read port other modules may use. Better Auth owns `user`, `session`, `account`, `verification`; the
`rate_limit` table backs authentication rate limits. Drizzle reads schemas from `src/lib/schema.ts` and
`src/features/*/schema.ts` (`drizzle.config.ts`); pg-boss's `pgboss` schema is not Drizzle's.

## Allowed imports

```text
app, worker  ->  feature public entries (index.ts, reader.ts, server.ts)
job-drafts   ->  job-intake (schema, reader), job-analysis (index), candidate-profile/reader   [sources.ts, schema.ts only]
job-matching ->  job-analysis, job-intake/reader, candidate-profile
job-analysis ->  job-intake/schema only
cv-import    ->  no other feature (the review action in src/app joins it with candidate-profile)
job-intake, candidate-profile  ->  identity/server
every module ->  src/lib (never the reverse)
```

- A module never imports another module's private files. No circular dependencies.
- `domain/` and `application/` import no Next.js, React, Drizzle, `src/lib/db|schema|env|queue`, pg-boss or
  another feature. They take dependencies as arguments (ports); `index.ts`/`sources.ts` bind them.
- `job-analysis` imports no candidate-profile or identity code, so extraction cannot see candidate data.
- `job-matching` cannot reach the AI gateway or the queue; its composition binds a queue that throws.
- UI components never touch the database. Route handlers and Server Actions validate input and delegate.
- `cv-import` never writes profile data: the route action `src/app/(app)/profile/import/actions.ts`
  passes ticked suggestions to the candidate-profile use cases. Its PDF parser is reachable only from
  `processing.ts`, which only the worker imports.
- These rules are enforced by `boundary.test.ts` in `job-analysis`, `job-matching`, `job-drafts` and `cv-import`, and
  `src/app/(app)/jobs/[id]/_analysis/boundary.test.ts`; `src/test/repository-guard.test.ts` checks that
  every repository sanitises database errors. Change a rule and its test together.

## Data flows

**Authentication.** Better Auth (`src/lib/auth.ts`, route `/api/auth/[...all]`) with email/password and
optional Google OAuth when its complete server-only credential pair is configured. Pages and actions call
`requireUser()`; route handlers use `withUser` (`src/lib/api-auth.ts`, not used by a feature route yet).
Ownership is checked in SQL in every repository.

**Job analysis.** Action `requestAnalysisAction` -> `job-analysis` request service (owner check, one active
run per job, rolling-24-hour quota, insert `pending`) -> pg-boss queue `job-analysis.extract` with
`{ analysisId, userId }` -> worker -> `processAnalysis` (claim, gateway call with the job text only, Zod
validation, grounding in code) -> `job_analysis` row `completed` or `failed` with a code. The job page
polls. Retry and stale recovery: `docs/ai-architecture.md` section 10.

**Match.** The job page calls `job-matching` `getMyMatch`: confirms ownership and a completed analysis,
reads the profile and skills in-process, and runs `scoreMatch` (`match-v1`). The code-written explanation
and the suggestions (`domain/explain-match.ts`) are computed from that result, and each suggestion's
estimate comes from re-running `scoreMatch` on a copy of the profile. Nothing is stored or sent.

**Drafts.** Action -> `job-drafts` service (owner check, completed analysis, usable profile, local endpoint
check, one active run per job and kind, daily limit) -> queue `job-drafts.generate` with
`{ draftId, userId }` -> worker -> `createDraftProcessor` (claim, refuse unless the gateway is verified
local, reload job, requirements and profile as the owner, then `generateDraft`: build the allowlisted
input, one draft call, grounding, and at most one correction call where it can change the result) ->
`job_draft` row. Edits are stored apart from the generated text. The evaluation harness runs the same
`generateDraft` ([ADR 0007](decisions/0007-one-correction-call-for-drafts.md)).

**Identity providers (ADR 0016, 0019).** Google and LinkedIn through Better Auth, keyed by the
provider subject. No implicit linking by e-mail; linking and unlinking from `/account` with a recent
sign-in; no provider token stored (`databaseHooks`); `audit_event` rows for link and unlink.

**CV import (ADR 0017).** `/profile/import` → `POST /api/cv-documents` (session, origin, size cap,
consent, file gate) → `cv_document` row and `cv.uploaded` audit row (per-user lock and limits) → file
to private storage → queue `cv-import.process` with `{ documentId, userId }` → worker: claim, read,
ClamAV scan, local-only gateway, bounded parse, one model call, grounding → `ready` with suggestions →
review action applies ticked items through candidate-profile → retention sweep purges after 30 days.

**Account deletion (ADR 0025).** `/account` → recent-session confirmation → mark the user pending and
delete sessions → pg-boss job with `{ userId }` and a 14-day `startAfter` → worker deletes external CV
objects, then deletes the user in a transaction so owned rows cascade → anonymized tombstone remains.

**Job import (ADR 0018).** `/jobs/new` → `previewJobImportAction` → `matchJobLink` (approved source and
strict ids, or "not supported yet" with no request) → hardened JSON fetch from the fixed API host →
plain-text form values and a signed provenance token → the user saves the normal form →
`createMyJobFromForm` keeps the import source only with a valid token.

**Application tracking.** Plain Server Actions in `job-intake/tracking`; status changes and their history
event are written in one transaction.

**Candidate onboarding.** The current release provides an owner-scoped resumable manual session and profile
navigation. AI turns remain provider-gated. The implemented flow is: an AI message
creates a pending turn and queues `{ turnId, sessionId, userId }`; the worker claims it,
reloads approved context, validates and grounds the response, and stores suggestions. A separate
transactional candidate-profile operation applies confirmed suggestions after a profile-revision check.
Manual onboarding and local-Ollama AI turns are implemented; cloud candidate-data processing still
requires ADR 0022 approval. CV/GitHub convergence and broader suggestion review remain open.

## Shared code (`src/lib`)

| File or folder                                                                         | Use                                                                     |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `db.ts`, `schema.ts`                                                                   | the Drizzle client; Better Auth and `rate_limit` tables                 |
| `db-error.ts`                                                                          | `guardRepository`: replaces database errors with a code-only error      |
| `health-repository.ts`                                                                 | the `select 1` behind `GET /api/health`                                 |
| `auth.ts`, `auth-config.ts`, `auth-error.ts`, `trusted-proxies.ts`, `safe-redirect.ts` | Better Auth setup and its pure helpers                                  |
| `authz.ts`, `api-auth.ts`                                                              | framework-free owner helpers; `withUser` for route handlers             |
| `env.ts` / `env-schema.ts`                                                             | validated environment (schema separate so tests and scripts can use it) |
| `log.ts`                                                                               | allowlist logger                                                        |
| `queue.ts`                                                                             | the only file that imports pg-boss                                      |
| `ai/`                                                                                  | gateway, Ollama and demo providers, local-only transport (`local-*.ts`) |
| `audit.ts`, `audit-events.ts`                                                          | `audit_event` writes and counts (fixed event names, ids only)           |
| `storage/`                                                                             | private file storage port: `local` (dev/test) and `s3` (SigV4 in code)  |
| `malware-scan.ts`                                                                      | ClamAV `INSTREAM` client, fails closed                                  |
| `net/`                                                                                 | public-address check and the hardened JSON fetch for job import         |
| `eval/`                                                                                | numeric and report helpers shared by the evaluation CLIs                |

Keep `shared` code generic. Put code in a module until a second module needs it.

## Onboarding boundary

The `candidate-onboarding` module contains the Phase 1A contracts plus the current owner-scoped runtime,
repository, queue and worker processor. It may import `identity/server` and `src/lib` and exposes a narrow
runtime entry point to the app and worker. Its current transactional apply path uses candidate-profile
schema objects; this is a deliberate stabilization exception that requires a follow-up boundary review,
not a reason to add broader cross-feature imports. The module must not call cloud candidate-data providers.
`cv-import` and `portfolio-import` remain source-specific and adapt into the shared suggestion contract
only after their existing security checks.

The profile now models certifications, achievements, preferences, contact details and professional links
through additive owner-scoped tables. AI suggestion application is implemented but lacks complete
integration/E2E acceptance; CV/portfolio convergence remains open.
