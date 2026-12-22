# AGENTS.md — JobPilot

AI-assisted job-search tool: candidates keep a profile, paste job postings, get requirements extracted
by a local model, see a deterministic match score, generate CV text and cover-letter drafts, and track
applications. A modular monolith in one Next.js package. `package.json`, migrations and the code decide
what exists; `docs/progress.md` records the status. Planned modules are not existing modules.

This file is the single source of rules for people and AI agents. Other docs link here instead of
repeating them.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Stack and commands

Next.js 16 App Router (Cache Components), React 19, strict TypeScript, Tailwind v4, PostgreSQL 17 +
pgvector (extension only, no vector columns), Drizzle, Better Auth, Zod 4, pg-boss, Gemini through the
Vercel AI SDK for job extraction (ADR 0011, 0015), and Ollama only through an explicit local/test
compatibility route for drafts or extraction. Candidate-data cloud routes remain disabled by default.
Vitest, Playwright, pnpm, Node >= 22.12.

| Task                                | Command                                                       |
| ----------------------------------- | ------------------------------------------------------------- |
| Dev server (port 3002) / worker     | `pnpm dev` / `pnpm worker`                                    |
| Database up / down                  | `pnpm db:up` / `pnpm db:down`                                 |
| Lint, types, format                 | `pnpm lint` · `pnpm typecheck` · `pnpm format:check`          |
| Unit tests (no DB, no model)        | `pnpm test`                                                   |
| Integration (needs DB `*_test`)     | `pnpm test:integration`                                       |
| End-to-end (builds and serves)      | `pnpm test:e2e`                                               |
| AI evaluation (manual, local model) | `pnpm ai:eval` · `pnpm ai:eval:drafts`                        |
| Migrations                          | `pnpm db:generate` (writes SQL) · `pnpm db:migrate` (applies) |

The checked-in `.env.example` is the configuration baseline; a local `.env` is an uncommitted
deployment override and may be stale. Candidate-data cloud processing must remain disabled unless the
documented consent, provider-policy and owner-approval gates are all satisfied.

## Hard rules

- Never commit, push, deploy, edit `.env`, or apply migrations without explicit approval. That includes
  keeping `db:generate` output. Never add `Co-Authored-By` or other attribution trailers to commits.
- Never overwrite or revert uncommitted work you did not make. One writer per working tree: check `git
status` first and stop if the tree changes under you.
- Read the relevant code before planning. If a doc and the code disagree, follow the code and say so.
- Smallest sensible change in the affected module. Reuse existing utilities, schemas and testkits first.
  No new dependency without a stated reason. Do not reorganise folders or add placeholder modules.
- Report exactly what was run versus mocked or faked. Never claim a build, test or migration passed
  unless you ran it. Unit tests never call a live model or need a running LLM.
- No `any` without a documented reason. Never disable lint or type checks to get green.
- Schema changes go only through Drizzle migrations. Migrations are an explicit deploy step, never run
  at app start. pg-boss owns its own `pgboss` schema.
- `.env.example`, `src/lib/env-schema.ts` and `src/lib/ai/factory.ts` stay in sync: change one, change all three.
- Job sources: no scraping. Use only public APIs whose terms allow it, through `job-intake/import`
  (ADR 0018); the server never fetches a pasted link.
- Authentication is Better Auth only; no custom session or password handling.
- Every protected read and write: session check, authorization, and an owner check in the SQL `WHERE`.
  Validate all input with Zod. Job text, uploads, web content and model output are untrusted.
- Queries live in repositories. Multi-write operations use a transaction. No unbounded queries.
- Models are called only through the AI gateway (`src/lib/ai`). Validate structured output before
  saving. Never fabricate candidate qualifications. Never execute model-generated code or SQL.
- Long-running work goes to pg-boss: idempotent, bounded retries, never held open in an HTTP request.
- Never log CV or profile contents, prompts, model output, tokens or PII (`src/lib/log.ts` is an allowlist).

## Privacy rules

- Only two modules may send candidate data to a model. `job-drafts` (CV tailoring, cover letters) sends
  profile fields through two allowlist layers: `src/features/candidate-profile/reader.ts`
  (`DraftProfile`) decides what the module can read, and `src/features/job-drafts/domain/model-input.ts`
  decides what is sent. `cv-import` sends the text of the user's own uploaded CV, after a malware scan
  and the user's consent, and stores only grounded suggestions the user reviews (ADR 0017).
- Candidate-data model calls are fail-closed behind task-specific provider routing, durable
  purpose-specific consent and provider eligibility checks (`src/lib/ai/consent.ts`). Cloud candidate
  processing remains disabled until the applicable provider privacy review and owner's approval.
  Local Ollama is only an explicit development/test compatibility path; it is not a production
  fallback or runtime requirement. No demo fallback outside development and test; failure ends the run.
- Extraction sees job text only. Matching (`job-matching`) is deterministic, in-process, computed on read.
- Nothing is applied for, sent or submitted automatically. Anything external needs explicit user approval.
- Queue payloads carry ids only (`{ analysisId, userId }`, `{ draftId, userId }`, `{ documentId, userId }`). The worker reloads
  data from the database as the owner. Never put profile, job or draft text in a payload.
- Details and limits: `docs/security.md`.

## Module map

| Path                             | Owns                                                                                    | Other modules import only                       |
| -------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `src/features/identity`          | `requireUser()`, the server-side session guard                                          | `server.ts`                                     |
| `src/features/candidate-profile` | profile, skills, experience, education, projects                                        | `index.ts`, `reader.ts` (read port)             |
| `src/features/job-intake`        | job postings, status, notes, interviews, dates, history, import                         | `index.ts`, `reader.ts`, `schema.ts` (FKs only) |
| `src/features/job-analysis`      | requirement extraction, grounding, `match-v1`, `job_analysis`                           | `index.ts`, `schema.ts` (FKs only)              |
| `src/features/job-matching`      | read-side match for the job page; cannot enqueue or call a model                        | `index.ts`                                      |
| `src/features/job-drafts`        | CV and cover-letter drafts, grounding, evaluation (`eval/`)                             | `index.ts`                                      |
| `src/features/cv-import`         | CV upload, scan, parsing, local extraction, suggestions                                 | `index.ts` (web), `processing.ts` (worker only) |
| `src/worker`                     | the pg-boss worker process (analysis, draft and CV queues)                              | nothing imports it                              |
| `src/lib`                        | shared infra: db, auth, env, log, audit, queue, `ai/`, `storage/`, `net/`, malware scan | anyone; it imports no feature                   |
| `src/app`, `src/components`      | routes and Server Actions; shared UI                                                    | feature entry points                            |
| `src/test`, `e2e`, `scripts`     | test database guard; Playwright; eval CLIs, migrate                                     | n/a                                             |

Import graph, exceptions and data model: `docs/architecture.md`.

## Read before working on...

- Module boundaries, imports, data flow, data model, where code goes: `docs/architecture.md`
- Writing an action, repository, service or test: `docs/conventions.md`
- Prompts, gateway, scoring, drafts: `docs/ai-architecture.md`; evaluation runs and metrics: `docs/ai-eval.md`
- Auth, rate limits, new input, logging, anything touching candidate data: `docs/security.md`
- Test suites, test database, e2e setup, CI: `docs/testing.md`
- UI, tokens, components, theming: `docs/DESIGN.md`
- Why something is built this way: `docs/decisions/`
- What is done, half-built, next, known issues: `docs/progress.md`
- Product plan, phases P0–P3 and the current phase: `docs/roadmap.md`

## Efficient development workflow

Use the existing documentation as the source of truth, then read and search only the files relevant to
the current task. Prefer targeted searches over repository-wide exploration. Treat completed audits and
architecture reviews as closed unless the code or requirements changed. Load skills, plugins, MCP tools,
or subagents only when the task needs them; routine implementation stays single-agent. Keep changes
focused and avoid unrelated refactoring. Run targeted tests while developing and reserve full regression
for meaningful milestone boundaries. Keep progress reports, diffs, and test output concise rather than
printing complete files or verbose logs. Record completed work and blockers in `docs/progress.md`, and
do not retry a reproducible environment failure until the conditions have changed. All existing security,
privacy, testing, migration, and approval safeguards remain in force.

## Roadmap

Current phase: **P1 foundation and architecture preparation**, following the active milestone in
`docs/roadmap.md` and the status in `docs/progress.md`. Do not start a later phase unless the owner
asks. Every AI recommendation must rest on
the user's actual profile and the specific job, and must show why. The rules above still win over the
roadmap: for example, "import jobs from URLs" means public APIs only, never scraping.

## Finishing a task

Run lint, typecheck and the relevant tests. Update the doc that describes the behaviour you changed, and
update `docs/progress.md`. Final report: what changed, modules affected, DB/API/config changes, checks
run and their results, known issues.
