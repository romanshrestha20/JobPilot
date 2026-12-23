# Conventions

How code is written here. Each rule points at a real file to copy from; read the example, not this
summary, before writing something similar. Boundaries are in `docs/architecture.md`, security rules in
`docs/security.md`, test suites in `docs/testing.md`.

## Naming and layout

- Files are kebab-case. Tests sit next to the code: `x.test.ts` (unit), `x.integration.test.ts`
  (PostgreSQL), `x.testkit.ts` (shared fakes and fixtures, not shipped). Example folder:
  `src/features/job-drafts/`.
- Factories are `createXRepository(db)`, `createXService(deps)`, `createXProcessor(deps)`. Use cases that
  act for the signed-in user are named `createMyJob`, `getMyProfile`, ... and take the session `user` as
  the first argument. See `src/features/job-intake/service.ts` and `index.ts`.
- DTO types end in `Dto`; database rows are `XRecord`; both are separate from Zod input schemas, which
  live in `validation.ts` (`src/features/job-intake/validation.ts`).
- A module is flat (`validation`, `repository`, `service`, `actions`, `form`, `ui/`) until it needs
  `domain/` and `application/`. Do not add empty layers. Reference: flat `src/features/job-intake/`,
  layered `src/features/job-analysis/`.
- `index.ts` is the public surface and composition root (imports `server-only`, binds `db`). Other
  modules import only from `index.ts`, `reader.ts` or `server.ts`.

## Errors and results

- Expected failures are values, not exceptions: `{ ok: true, ... } | { ok: false, reason | errors }`.
  `not_found` covers a missing, a malformed and someone else's id alike, so ownership never leaks
  (`src/features/job-intake/service.ts`, `UpdateJobResult`).
- Failures that are stored or shown use a fixed code list, never provider or database text
  (`src/features/job-drafts/domain/draft-state.ts`, `FAILURE_CODES`; `src/lib/ai/errors.ts`).
- Every repository is wrapped in `guardRepository` so a database error carries only a SQLSTATE code and a
  constraint name (`src/lib/db-error.ts`; applied in `src/features/job-intake/repository.ts`).
- Log with `src/lib/log.ts` only. It is an allowlist: add a field only after checking it can never hold
  user content. Log events, codes, ids and counts; never messages, prompts, profile or job text.
- `redirect()` and `notFound()` throw; keep them outside `try/catch`.

## Server Actions

Pattern: `"use server"`; `requireUser()` first; read `FormData` into plain strings; call the service;
return a form state or `redirect()`. Ids from the form are untrusted. Reference:
`src/features/job-intake/actions.ts` with `form.ts` (state types, `readJobForm`, `toFieldErrors`) and
`ui/` (client forms using `useActionState`). Route-private actions that join modules live beside their
route (`src/app/(app)/jobs/[id]/_analysis/actions.ts`, `_drafts/actions.ts`) because feature modules may
not import React or Next.js.

Route handlers wrap the handler in `withUser` (`src/lib/api-auth.ts`: 401 signed out, 404 not owned).
The only route today is Better Auth's `src/app/api/auth/[...all]/route.ts`. Protection never relies on
`src/proxy.ts`.

## Database access

- Every user-owned table has `user_id NOT NULL REFERENCES user(id) ON DELETE CASCADE`. Children use a
  composite foreign key `(job_id, user_id)` to the parent so a row cannot point at another user's job
  (`src/features/job-intake/schema.ts`, `application_note`).
- The repository is an interface (port) plus `createXRepository(db)`. Every method takes the owner's
  user id and puts it in the SQL `WHERE`; there is no lookup by id alone. Reference:
  `src/features/job-intake/repository.ts`.
- Lists are bounded (`limit`, `offset`, or a fixed cap). Multi-write operations use a transaction; races
  on a count limit take `pg_advisory_xact_lock` first (`src/features/candidate-profile/skills/repository.ts`).
  State changes of queued work are conditional `UPDATE`s (`src/features/job-analysis/repository.ts`).
- Constraints (CHECK lengths, enums, partial unique indexes) live in `schema.ts` next to the table;
  timestamps are `timestamptz`. Treat the database as the last line of defence, not the first.
- Migrations: edit `schema.ts`, `pnpm db:generate`, read the SQL, then ask for approval to run
  `pnpm db:migrate`. Never edit an applied migration. CI checks that migrations and schema agree.

## Validation

Zod 4 at every boundary: form input (strict objects reject unknown keys and client-supplied `id`,
`userId`, status), environment (`src/lib/env-schema.ts`), queue payloads (`z.strictObject`, see
`src/features/job-drafts/application/draft-queue.ts`), and model output (the gateway validates against
the caller's schema; features then ground it in code, e.g. `domain/grounding.ts`).

## Model calls and queued work

- One path to a model: `createAiGateway` in `src/lib/ai/gateway.ts` (timeout, size limit, schema
  validation, no retry, no fallback). Candidate data goes only through `createCandidateGateway`; Gemini/Groq are production routes behind consent and owner approval, while Ollama is local/test compatibility only.
- Prompts are versioned constants (`PROMPT_VERSIONS` in `src/features/job-drafts/domain/prompt.ts`); bump
  the version with any wording change. Model text is data to validate, never an instruction to follow.
- A queue handler is a use case that returns an outcome; the row in the database is the state machine, and
  a duplicate delivery must change nothing. Reference: `src/features/job-drafts/application/process-draft.ts`
  and its policy `domain/processing-policy.ts`. The queue wrapper is `src/lib/queue.ts`; wiring is
  `src/worker/index.ts`.

## Tests

- Unit tests need no database, network or model. Fake the port: the in-memory repository
  (`src/features/job-drafts/memory-repository.testkit.ts`) or a stub gateway
  (`src/features/job-drafts/application/process-draft.test.ts`).
- Integration tests use `connectTestDatabase()` and `createTestUser()` from `src/test/integration-db.ts`
  and clean up the users they create (`src/features/job-intake/job-intake.integration.test.ts`). Every
  owner-scoped path has a cross-user negative test.
- Boundary tests read source files and assert import rules (`src/features/job-matching/boundary.test.ts`).
  A new module gets one.
- E2E specs use the `registeredUser` fixture and the helpers in `e2e/support.ts` (`seedJobs`,
  `signInViaApi`, ...). They fail on any browser console error. Local model calls are faked with
  `e2e/fake-ollama.ts`. Layout tests wait for streamed content before measuring.
- Say in the report which checks ran and which were faked. Details: `docs/testing.md`.

## UI

Use the primitives in `src/components/ui/` and layout parts in `src/components/layout/`; colours come from
tokens, never `dark:` variants. Add a navigation item only when its page exists. Rules and tokens:
`docs/DESIGN.md`.
