# ADR 0023: Profile suggestions, provenance and explicit confirmation

- **Status:** Accepted 2026-12-16 by the owner. Phase 1A implements contracts only; profile writes remain
  outside the Phase 1A scope.
- **Related:** ADR 0008, 0017, 0020; `docs/features/candidate-onboarding.md`.

## Context

AI onboarding, CV import and future imports produce untrusted claims. Confirmed profile data must remain
separate from suggestions and must be applied only after explicit user review.

## Decision

Introduce an onboarding-owned suggestion record with typed target, operation, proposed value, source,
evidence, base profile revision and lifecycle status. Rejected suggestions remain until conversation
deletion. General confirmed profile provenance is deferred, as approved, but suggestion provenance is
mandatory for review and audit.

The user can accept, edit or reject each suggestion. The application validates edited values through the
existing candidate-profile schemas. AI output cannot call profile repositories directly.

## Alternatives

- Auto-apply high-confidence facts: rejected because confidence is not evidence and candidate data is
  sensitive.
- Store only the final profile: rejected because review, conflict resolution and deletion require the
  proposed value and source.
- Build one provenance table immediately: deferred to avoid coupling all existing profile writes to a
  new cross-cutting model before its display semantics are approved.

## Consequences

The system stores more intermediate candidate data and needs retention/deletion controls. CV and portfolio
modules can converge on the suggestion DTO later without surrendering their current security boundaries.

## Security and testing

Evidence must be verified against the cited source message or imported document. Tests cover unsupported
claims, edited values, duplicate suggestions, rejection retention, cross-user reads and application only
after confirmation.

## Unresolved

Whether accepted suggestions should display provenance permanently on the profile remains open.
