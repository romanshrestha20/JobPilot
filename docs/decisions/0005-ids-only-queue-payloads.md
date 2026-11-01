# ADR 0005: Queue payloads carry ids only

- **Status:** Accepted (stated in [ADR 0001](0001-pg-boss.md); recorded here as its own rule 2026-10-30).
- **Related:** `src/features/job-analysis/application/analysis-queue.ts`,
  `src/features/job-drafts/application/draft-queue.ts`, `docs/security.md`.

## Context

pg-boss stores every job in PostgreSQL (`pgboss` schema), with its own retention and backups. Anything
in a payload becomes a second copy of that data, outside the application's ownership checks.

## Decision

A payload is `{ analysisId, userId }` or `{ draftId, userId }`, validated by a `z.strictObject` on both
send and receive. It never holds job text, profile data, prompts or generated text. The worker reloads
everything from the database as the owning user, and treats the payload's `userId` as a claim to verify.
The singleton key is the row id, so a repeated send is a no-op.

## Consequences

- A forged payload with another user's id reaches nothing: reads are owner-scoped in SQL (covered by
  `src/worker/*.integration.test.ts`).
- Extra reads per attempt, in exchange for queue tables that hold no personal data and survive being lost:
  stale `pending` rows are re-enqueued from the database (`recover-stale.ts`).
- A new queue or a new payload field needs this decision revisited, not a quiet schema change.
