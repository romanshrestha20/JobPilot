# ADR 0026: CV and onboarding suggestion convergence

- **Status:** Accepted 2026-12-16 by the owner. Existing CV and portfolio paths remain unchanged in
  Phase 1A; convergence is a later integration boundary.
- **Related:** ADR 0017, 0023, `src/features/cv-import/`, `docs/features/candidate-onboarding.md`.

## Context

CV import already has secure upload, scanning, local extraction, grounding and review. Onboarding will
introduce a general suggestion lifecycle. Duplicating profile-application logic would create inconsistent
confirmation and concurrency behavior.

## Decision

Keep CV import as the owner of files, scanning, parsing, local-only extraction and CV retention. Add an
adapter from grounded CV proposals to the shared profile-suggestion contract. The existing CV review path
must migrate to the same transactional apply operation before or with Release 1 completion.

Portfolio import follows the same adapter pattern but retains its source validation and fingerprinted
re-import rules. No provider is allowed to bypass review.

## Alternatives

- Move CV parsing into onboarding: rejected because it weakens the existing malware and storage boundary.
- Keep separate apply paths permanently: rejected because revision, duplicate and rollback rules would
  diverge.
- Store all imported data in one generic document table: rejected because source-specific retention and
  security policies differ.

## Consequences

The shared suggestion contract must represent CV evidence, conversation evidence and portfolio payloads.
Existing CV tests must continue to prove local-only model access and immediate unsafe-file deletion.

## Security and testing

Add adapter tests, cross-source duplicate tests, source-specific evidence tests and an end-to-end flow for
CV extraction followed by onboarding review. No real candidate CV is sent to a cloud provider.

## Unresolved

Whether portfolio provenance becomes permanent profile provenance remains deferred.
