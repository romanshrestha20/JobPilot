# ADR 0021: Onboarding sessions and conversations

- **Status:** Accepted 2026-12-16 by the owner. Phase 1A contracts authorized; implementation remains
  limited to the approved Phase 1A scope.
- **Related:** ADR 0003, 0005, 0008, 0017, 0020; `docs/features/candidate-onboarding.md`.

## Context

JobPilot needs optional, resumable hybrid onboarding. Conversation data is user-owned candidate data and
must not be confused with confirmed profile data.

## Decision

Add an owner-scoped onboarding module with sessions, messages and queued turns. Manual and AI onboarding
share one session. Sessions are resumable, pausable, skippable, completable and deletable. Skipping is a
resumable terminal choice, not data deletion. Queue payloads contain
only `{ turnId, sessionId, userId }`. Workers claim turns conditionally and reload all data by owner.

The worker records `enqueue_failed` when queue submission fails. A user retry creates a new idempotent
turn; a duplicate delivery cannot create a second assistant response. Skipped sessions can be resumed
later without losing saved manual progress.

## Alternatives

- Store onboarding only in the profile: rejected because partial and rejected information would become
  indistinguishable from confirmed facts.
- Keep conversations only in browser storage: rejected because resumability, deletion and recovery need
  a server-owned lifecycle.
- Synchronous model calls in Server Actions: rejected because long-running work must use pg-boss.

## Consequences

The database retains conversation text until user deletion. A deleted session makes queued work terminal;
in-flight provider results are discarded by conditional persistence. The feature needs bounded message
and turn limits, deletion tests and a backup-retention statement.

## Security and testing

Every table and query is owner-scoped. Messages are never logged. Tests cover queue failure, duplicate
delivery, deletion during processing, cross-user access, bounded lists and replayed idempotency keys.

## Unresolved

Exact message and session limits, application-layer encryption, and provider-specific consent wording
remain approval items.
