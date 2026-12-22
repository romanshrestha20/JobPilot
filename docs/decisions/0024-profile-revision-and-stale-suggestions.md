# ADR 0024: Transactional profile revision and stale suggestion handling

- **Status:** Accepted 2026-12-16 by the owner. Phase 1A implements the revision contract; persistence is
  deferred to the approved Phase 1B migration and implementation work.
- **Related:** ADR 0008, 0017, 0023; `src/features/candidate-profile/`.

## Context

Suggestions can become stale while a user edits the profile manually or applies another import. Existing
profile mutation paths must participate in one concurrency model.

## Decision

Add a monotonic `candidate_profile.revision`. Every profile mutation path increments it in the same
transaction as its write. Suggestions store `base_revision`. Batch application locks the profile, checks
the revision and re-runs duplicate/conflict validation before writing.

If the revision changed, the suggestion is marked `stale` and shown for re-review. No automatic overwrite
or merge is performed. Applying a batch increments the revision once, even when it changes multiple
tables.

## Alternatives

- Compare only `updated_at`: rejected because child-table edits do not reliably update the profile row.
- Last-write-wins: rejected because it can silently erase confirmed candidate data.
- Per-field revisions: deferred; the first release needs a simpler profile-wide invariant.

## Consequences

All existing profile services and future expanded-profile services must share a transaction-capable
persistence port. This is a prerequisite for Release 1 and requires integration tests for every mutation
path.

## Security and testing

The revision check is an integrity control, not an authorization check; owner-scoped SQL remains required.
Tests cover concurrent manual edit/application, duplicate retries, rollback and revision monotonicity.

## Unresolved

Whether a stale suggestion should be automatically re-grounded or only re-reviewed is open; Release 1
uses re-review only.
