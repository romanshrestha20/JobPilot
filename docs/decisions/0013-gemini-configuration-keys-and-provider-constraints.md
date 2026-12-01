# ADR 0013: Gemini configuration, API key and database provider constraints

- **Status:** Accepted 2026-11-29 by the owner ("complete all the implementation of the phases as approved plans"); implemented for extraction the same day, see "Implementation" below. Only the owner edits `.env`.
- **Related:** ADR 0009, 0011, 0012, 0014, `src/lib/env-schema.ts`, `.env.example`,
  `src/lib/ai/factory.ts`, `drizzle/0008_job_analysis.sql`, `drizzle/0012_job_draft.sql`,
  `docs/deployment.md`.

## Context

- The environment contract is `env-schema.ts:28-37`, with checks at `:39-70`. `.env.example`,
  `env-schema.ts` and `factory.ts` must change together (`AGENTS.md`).
- `ollama-provider.ts:9` has no default model on purpose ("a hardcoded model name would hide
  misconfiguration").
- Provider and failure codes are CHECK constraints:
  - `job_analysis_provider_allowed`: `('ollama', 'demo')` (`0008:21`);
  - `job_draft_provider_allowed`: `('ollama')` (`0012:25`);
  - the failure-code constraints were last changed in `0009` (analysis) and `0013` (drafts).
- The latest migration is `0016_job_deadline_category.sql`; names are snake_case by subject.

## Decision (proposed)

### Environment

| Variable                                     | Rule                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `LLM_PROVIDER`                               | `gemini \| ollama \| demo`, default `gemini` since 2026-12-01 (ADR 0015; was `ollama`)         |
| `LLM_DRAFT_PROVIDER`                         | not implemented; drafts are Ollama-only until ADR 0012 is accepted                             |
| `LLM_MODEL`, `LLM_DRAFT_MODEL`, `OLLAMA_URL` | unchanged: the Ollama models and endpoint                                                      |
| `GEMINI_API_KEY`                             | required when either purpose uses `gemini`, otherwise not read; server-only                    |
| `GEMINI_MODEL`                               | required when either purpose uses `gemini`; no default (chosen by ADR 0009's model selection)  |
| `GEMINI_DRAFT_MODEL`                         | optional; unset means drafts use `GEMINI_MODEL` (mirrors `draftModelName`, `factory.ts:17-19`) |
| `LLM_TIMEOUT_MS`                             | unchanged, shared by both providers                                                            |

- The key is never given a `NEXT_PUBLIC_` name, never logged (`log.ts:34-48` already drops unknown
  fields), never part of an error or a result, and never in a queue payload.
- `.env.example` and `.env.production.example` get commented Gemini lines with no value. The owner adds
  the real key to `.env`. CI, e2e and unit tests need no key (`ci.yml`, `playwright.config.ts` unchanged).
- `Dockerfile:23` build-time placeholders stay Ollama; the key is a runtime secret.

### Database

- `0017_job_analysis_gemini_provider.sql`:
  - `job_analysis_provider_allowed` becomes `('ollama', 'gemini', 'demo')`;
  - a nullable `requested_provider` column, with the same allowed values, set by the analyse action
    from the configuration at request time; `gemini` is written only after the server has checked
    `confirmExternal` (ADR 0011);
  - the failure-code constraint gains `rate_limited` and `provider_changed` (ADR 0014).
- `0018_job_draft_gemini_provider.sql`, only with ADR 0012: the same three changes for `job_draft`,
  with `('ollama', 'gemini')`.
- Rows from before the migration have `requested_provider` null. The worker treats null as "not
  approved for an external provider": a pending legacy run under a `gemini` configuration fails with
  `provider_changed` and sends nothing.
- The constraints are built from constants: `ANALYSIS_PROVIDERS` (`job-analysis/schema.ts:86-87`),
  `DRAFT_PROVIDERS` (`job-drafts/schema.ts:95-96`) and each module's `FAILURE_CODES`
  (`job-analysis/schema.ts:82-83`, `job-drafts/schema.ts:90-91`). The code change is the constants and
  the column; `pnpm db:generate` writes the SQL. Numbers are checked against
  `drizzle/meta/_journal.json` when generated.
- Both are a production deploy step (`docs/deployment.md`), never run at start-up.
- **Rollback:** the old constraints cannot be restored while rows hold `gemini` or the new failure
  codes. A rollback first deletes or re-labels those rows (a decision recorded in
  `docs/deployment.md`).

## Approval gates (ADR 0009)

- **G2 Environment files.** `.env.example` and `.env.production.example` change only with approval,
  together with `env-schema.ts` and `factory.ts`. `.env.example` currently carries an uncommitted local
  change (`BETTER_AUTH_URL` on port 3002) that is not to be committed; only the Gemini lines are staged.
- **G3 API key.** The owner creates the key and adds it to `.env`. Claude never reads, prints or edits
  `.env` or the key. No key is needed for unit, integration or e2e tests.
- **G4 Keep migrations.** `pnpm db:generate` may run for `0017` only after approval to keep its output,
  and for `0018` only after ADR 0012 is accepted.
- **G5 Apply migrations.** Applying to the local development database needs its own approval; the test
  database is migrated by the test harness. Production is a deploy step in `docs/deployment.md`.

## Consequences

- Misconfiguration fails at start-up, not at the first call.
- Each run records which provider the user approved, so a configuration change between request and
  processing can never send data to a provider the user did not approve.
- Two migrations if both ADR 0011 and 0012 are accepted; one if only extraction moves.

## Implementation (2026-11-29)

- `GEMINI_API_KEY` and `GEMINI_MODEL` are in `env-schema.ts`, `factory.ts`, `.env.example` and
  `.env.production.example` (commented, no value).
- **Revised:** `LLM_DRAFT_PROVIDER` and `GEMINI_DRAFT_MODEL` are deferred to ADR 0012.
- `drizzle/0017_job_analysis_gemini_provider.sql` is generated and `drizzle-kit check` is clean. It
  contains:
  - the widened provider constraint;
  - the `requested_provider` column and its constraint;
  - `rate_limited` and `provider_changed` in the failure-code constraint.

  It touches `job_analysis` only; `0018` is not generated.

- Applied to the guarded test database by the test harness. **Not applied to the local development
  database**: the command was blocked by a permission check. Until the owner runs `pnpm db:migrate`,
  a dev server running the new code fails on `requested_provider`.
- **Revised, legacy rows:** a null `requested_provider` blocks only an external provider, the same
  rule as ADR 0011's revised point 4.
