# ADR 0025: Conversation retention and account deletion

- **Status:** Accepted 2026-12-16 by the owner; implemented 2026-12-17. Production release still
  requires validating the deployed worker, storage deletion and backup procedure.
- **Related:** ADR 0003, 0006, 0017, 0021; `docs/security.md`.

## Context

The product retains conversations until the user deletes them. Public release also requires account
deletion, including stored candidate data and queued work.

## Decision

Provide explicit conversation deletion and account deletion. Account deletion immediately deactivates the
user, removes sessions, schedules an id-only purge after a 14-day hold, deletes stored CV objects before
the database rows, and removes onboarding sessions/messages/turns/suggestions, profile and import rows
through foreign-key cascades. The purge leaves only an irreversible email hash and deletion timestamps in
a tombstone for operational records. No new login or profile operation is permitted for a deleting user.

Backups follow a documented retention window. The application promises deletion from active storage, not
instant physical erasure from immutable backups; restored backups must be reprocessed before reuse.

## Alternatives

- Rely only on database cascade: rejected because private CV files live outside PostgreSQL.
- Soft-delete forever: rejected because it conflicts with user deletion and increases exposure.
- Delete conversations automatically after a short period: rejected by the approved retention decision.

## Consequences

Account deletion is implemented as a durable pg-boss job with bounded retries and a worker recovery sweep.
Deployment still needs orphan-file reconciliation and verification that workers cannot persist data after
the account enters deletion.

## Security and testing

Tests cover active and queued work, storage failure, retries, restored-backup procedure documentation,
cross-user deletion attempts and audit records containing IDs/codes only.

## Unresolved

Backup duration, legal retention exceptions and operator authorization for failed object deletion require
approval.
