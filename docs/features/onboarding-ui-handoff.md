# Onboarding UI/UX Backend Handoff

Status: backend contracts and manual onboarding are implemented locally. The UI can proceed against
the contracts below, but Release 1 acceptance is still blocked by isolated database/browser testing,
shared import convergence and production infrastructure verification.

## Journeys

- Start or resume one owner-scoped manual, AI or hybrid session.
- Save the current section, pause, skip, resume, complete or delete a session.
- Review, edit, accept or reject AI suggestions; apply accepted suggestions as a batch.
- Upload a CV, wait for scanning/extraction, review grounded proposals, apply or dismiss them, and
  delete the document.
- Import public GitHub repository metadata as a reviewable project proposal; approval is required
  before profile persistence.

## Profile contracts

The confirmed profile remains the source of truth. Optional fields are validated by the candidate-
profile services: contact, preferences, certifications, achievements and professional links. Existing
headline, summary, location, experience, education, skills, projects, languages and work modes remain
available through their existing services. Every successful profile mutation increments the bigint
profile revision in the same transaction.

All protected operations require the authenticated user and owner-scoped repository predicates.
Unknown fields are rejected by strict Zod schemas. URLs are HTTPS-only and are never fetched by the
server. Manual edits write directly through profile services and do not require AI approval.

## Session and processing states

Session states: `active`, `paused`, `skipped`, `completed`, `deleted`.

Allowed resumable states are `active`, `paused` and `skipped`. One active/resumable session is allowed
per user. Limits are configurable and validated: 50 stored conversations, 200 messages per
conversation, 8,000 characters per user message, 100 AI turns per rolling day and one concurrent turn
per session.

AI turns are `pending`, `processing`, `completed`, `failed` or `cancelled`. Queue payloads contain IDs
only. Provider access is authorized immediately before the gateway is obtained, after owner checks and
purpose-specific consent checks.

When a worker claims a turn it increments `attempts` and records `processing_started_at`. Recovery
reclaims pending or processing turns older than the configured lease, using a transaction-level lock
so concurrent recovery runs do not duplicate work. Recovered turns are re-enqueued with a singleton
key. After three total attempts (two retries) recovery marks a turn terminal with
`retries_exhausted`; it never deletes the turn or its conversation. A crash before completion is
therefore recoverable, while duplicate delivery is harmless because claiming is conditional.

## Suggestion review

Suggestion states are `pending`, `accepted`, `edited`, `rejected`, `stale`, `expired` and `applied`.
Suggestions carry a target, operation, proposed value, evidence, identity key and base profile
revision. The UI must show the existing value, proposed value, evidence, conflict/duplicate state and
the current review status. Applying a suggestion must be explicit; AI never writes confirmed profile
data directly.

Stale revisions must be re-reviewed. Repeated queue deliveries and repeated review operations are
safe no-ops after conditional ownership/status checks. Batch application is intended to be atomic,
revision-checked and rollback-safe.

## CV and GitHub processing

CV states are `pending`, `scanning`, `extracting`, `ready`, `rejected` and `failed`. Scanning precedes
parsing; private storage and malware scanning are mandatory in production. Parser/provider failures
use bounded retries, and rejected or failed files are deleted when possible.

GitHub proposals preserve source, source ID, source URL, source update time and a fingerprinted import
record. Repository activity is not a claim of skill proficiency or experience duration. Re-imports
must preserve user edits.

CV, GitHub and AI onboarding proposals retain source-specific extraction, review and provenance, then
normalize into `createSharedProfileSuggestionApplication`. The shared contract requires a source,
idempotency key, base revision, provenance evidence, operation and a strict target-specific value.
The transaction locks the owner profile, rejects stale revisions, validates ownership and target data,
detects normalized duplicates and conflicts, increments revision once for the applied batch, and rolls
back all profile writes on failure. AI suggestion status finalization occurs in that same transaction;
CV document claims and GitHub source fingerprints remain source-specific idempotency boundaries.
Direct manual profile services continue to write independently and do not enter suggestion review.

## Consent and unavailable states

Candidate-data cloud processing is disabled by default. Missing consent, revoked consent, a disabled
route or a failed provider authorization must render an unavailable/manual-fallback state. These are
distinct from invalid input, stale suggestions and retryable provider failures. No UI state should
imply that an unavailable AI route silently used another provider.

## Reuse and constraints

Reuse existing `PageShell`, `PageHeader`, form-field components, profile section components, server
actions and feature entry points. Do not add a new REST API solely for onboarding. Preserve owner checks,
strict schemas, IDs-only queue payloads, retention rules and the Copper Horizon tokens already used by
the application.

## UI milestone contract

The onboarding workspace uses a responsive two-column hierarchy: a persistent section rail from
`lg` upward and one active work surface; on smaller screens the rail becomes compact stacked
navigation. Sections are About you, What you want, Experience, Education, Skills, Projects,
Credentials, Professional links and Review. Existing profile editors remain the write surface for
manual data, so prefilled confirmed values are edited directly and do not enter suggestion review.

AI conversation and suggestion review appear only for AI or hybrid sessions. Review keeps status,
proposed value and grounding evidence visible, uses separate valid forms for review decisions and
batch application, and never implies that unavailable AI silently fell back to another provider.
The shared application service remains the only imported/AI profile-write boundary.

The UI uses Copper Horizon Warm Ivory/Night Ink surfaces, Muted Copper for primary direction and
Antique Gold only for AI indication. Interactive controls have visible labels, keyboard focus rings,
semantic progress navigation, live conversation updates and responsive layouts without horizontal
overflow. Final browser acceptance remains conditional on Playwright infrastructure availability.

## Acceptance limitations

- Real Gemini/Groq candidate-data processing remains disabled pending privacy, terms, region, retention,
  budget and owner approval.
- The additive lease columns and recovery worker are implemented locally; migration `0030` is prepared
  but not applied. The live ledger was rechecked on 2026-12-19 and confirms migrations `0025`–`0029`
  by matching hashes; `0030` and `0031` are not applied.
- Migration `0031` is prepared for normalized owner-scoped uniqueness on certifications, achievements
  and professional links. Run the duplicate preflight in `docs/migrations/phase-1b-duplicate-preflight.sql`
  against an isolated copy before approval; the live preflight returned no duplicates and performed no
  deletion.
- PostgreSQL concurrency, rollback and cross-source integration tests are prepared but require the
  isolated test database. Browser acceptance remains outside this backend milestone.
- PostgreSQL, ClamAV, private storage, backup/restore and Playwright acceptance require isolated
  infrastructure that is unavailable in the current sandbox.
