# Intelligent Candidate Onboarding and Profile Assistant

Status: expanded profile persistence, manual onboarding, local-Ollama AI turns and transactional
suggestion application implemented. CV/GitHub convergence and cloud AI remain open.

## Scope

Release 1 is one coordinated release containing optional, resumable hybrid onboarding: guided manual
steps, an AI conversation, reviewable suggestions, explicit confirmation, profile integration, and
security/regression evaluation. LinkedIn professional-history import and voice onboarding remain outside
this milestone.

The existing profile remains the source of truth. The onboarding module owns sessions, messages, turns,
suggestions and their evidence; it never writes confirmed profile facts directly.

## Expanded profile proposal

Existing `candidate_profile`, skills, experience, education, projects and skill-link tables remain
unchanged in shape except for the approved revision counter. New information is split by lifecycle:

| Responsibility                                                           | Proposed storage                                   | Reason                                                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------- |
| Phone and optional public contact preferences                            | `candidate_contact`, one row per user              | Avoids duplicating Better Auth e-mail and isolates sensitive contact data |
| Titles, industries, employment types, locations, availability and salary | `candidate_preference`, one row per user           | These values are read together and are not independently referenced       |
| Certifications                                                           | `candidate_certification`, one row per certificate | Repeating records need dates, issuer and independent editing              |
| Achievements                                                             | `candidate_achievement`, one row per achievement   | Repeating evidence-bearing records need independent review                |
| Professional links                                                       | `candidate_professional_link`, one row per link    | Type-specific uniqueness and safe URL validation                          |

### Proposed fields and validation

`candidate_contact`:

- `user_id` primary/unique owner key
- `phone` nullable, normalized E.164-style string, maximum 32 characters
- `visibility` enum `private|application`, default `private`
- `created_at`, `updated_at`

The authenticated e-mail remains in Better Auth and is not copied into the profile. No address or
government identifier is collected in Release 1.

`candidate_preference`:

- `user_id` primary/unique owner key
- `preferred_job_titles` text array, 0–20 entries, each 1–120 characters
- `preferred_industries` text array, 0–20 entries, each 1–120 characters
- `employment_types` text array from `full_time|part_time|contract|temporary|internship|freelance`
- `preferred_locations` text array, 0–20 entries, each 1–120 characters
- `availability` enum `immediate|notice_period|specific_date|not_looking`
- `notice_period_days` nullable integer 0–730
- `available_from` nullable date
- `salary_min`, `salary_max` nullable integer, non-negative and `min <= max`
- `salary_currency` nullable three-letter uppercase code
- `salary_period` nullable `hourly|monthly|yearly`
- timestamps

The database enforces array bounds through application validation plus checks where practical. The
service canonicalizes whitespace, case-insensitive duplicates and empty values before persistence.

`candidate_certification`:

- `id`, `user_id`
- `name` required, 1–160 characters
- `issuer` nullable, 1–160 characters
- `issued_month`, `expires_month` nullable first-of-month dates between 1950 and 2100
- `credential_url` nullable HTTPS URL, never fetched by the server
- `credential_id` nullable, 1–160 characters
- `created_at`, `updated_at`

Uniqueness is a user-scoped normalized key over name and issuer. Expiry cannot precede issue date.

`candidate_achievement`:

- `id`, `user_id`
- `title` required, 1–160 characters
- `description` required, 1–1200 characters
- `achieved_month` nullable first-of-month date
- optional owner-scoped `experience_id` or `project_id` relationship, never cross-user
- timestamps

`candidate_professional_link`:

- `id`, `user_id`
- `kind` enum `github|linkedin|portfolio|website|other`
- `label` nullable, 1–80 characters
- `url` required HTTPS URL, maximum 2048 characters, never fetched
- `created_at`, `updated_at`

Use a unique normalized URL per user and a bounded maximum of 20 links. LinkedIn is a link value only;
this table does not grant professional-history import.

All new rows use `user_id NOT NULL REFERENCES user(id) ON DELETE CASCADE`. Existing profile rows remain
valid with all new fields absent. No migration is generated or applied in Phase 0.

## Onboarding state machine

```text
active -> paused -> active
active -> completed
active -> skipped
active -> deleted
paused -> deleted
paused -> skipped
skipped -> active
skipped -> completed
completed -> deleted
```

An AI turn has its own state:

```text
pending -> processing -> completed
pending -> failed
processing -> failed
processing -> cancelled
```

Queue submission failure is persisted as `failed` with `enqueue_failed`; the user can retry with a new
idempotency key. A duplicate queue delivery is a no-op after a conditional claim.

## Suggestion lifecycle

```text
pending -> accepted -> applied
pending -> edited -> applied
pending -> rejected
pending -> stale
pending -> expired
```

Only `pending` suggestions can be accepted, edited or rejected. `accepted` and `edited` are temporary
review states and can only be applied by the transactional batch operation. A stale suggestion must be
re-reviewed against current profile values. Rejected suggestions remain until the conversation is
deleted, as approved.

## Conversation and deletion behavior

Deleting a conversation atomically marks its session deleted and removes messages, turns and suggestions
after cancelling queued work where possible. A worker that starts after deletion loads the owner-scoped
turn, sees the terminal state, and exits without calling a provider. A worker already in a provider call
cannot be reliably recalled; its result is discarded by a conditional update and never persisted.

Database backups are a separate retention copy. Public release requires documented backup expiry and
restore procedures. Application deletion cannot claim immediate physical erasure from backups; it must
document the backup retention window and ensure restored backups are expired or re-deleted before reuse.

## AI response contract

The model response is a strict discriminated union, not generic values:

- `answer`: facts and optional clarification questions
- `clarification`: one or more bounded questions, no profile changes
- `review`: proposed changes requiring user review
- `completion`: no more required questions and a review summary

Every fact has a fixed target kind, a typed value object, a source message id and a quoted evidence
span. The application rejects unknown keys, oversized strings, unsupported target kinds, invalid dates,
unbounded arrays and evidence that cannot be found in the cited user message after deterministic
normalization.

Semantic evidence validation is conservative: exact/normalized phrase containment is required for names,
dates, organizations, credentials and numeric claims; a fact is rejected when only an inferred synonym
supports it. A model may ask for clarification instead of guessing. Unsupported qualifications,
achievements, seniority, years or outcomes are never stored as suggestions.

## Release 1 UX

The signed-in profile page offers “Start or resume onboarding”. The user chooses Manual or AI, may switch
methods, may skip at any point, and sees saved progress. Manual steps reuse existing profile forms. AI
turns are queued and polled; each response produces review cards showing current value, proposed value,
evidence, conflict status and Accept/Edit/Reject controls. Existing values are never overwritten without
confirmation.

At 375px the flow is single-column, keyboard complete, has named controls and `aria-live` updates for
turn completion. Loading, empty, provider failure, stale suggestion, no-evidence and retry states are
explicit. The manual path remains available whenever a provider is unavailable.

## Profile revision and atomic application

Add `candidate_profile.revision bigint NOT NULL DEFAULT 0`. Every existing profile mutation path—profile,
skill, experience, education, project, link tables and future expanded-profile services—must increment it
inside the same transaction as its write. A suggestion stores `base_revision`.

`applyMyProfileSuggestions(userId, suggestionIds, idempotencyKey)` runs one transaction:

1. Lock the owner profile and selected pending suggestions.
2. Verify ownership, lifecycle, base revision and current duplicate/conflict rules.
3. Validate edited values again with the same profile schemas.
4. Apply all changes through candidate-profile persistence ports.
5. Write provenance and audit rows.
6. Increment the revision once.
7. Mark every applied suggestion and commit.

Any failure rolls back the complete batch. A retry with the same idempotency key returns the original
result; a different key sees already-applied suggestions and performs no duplicate write.

## Future CV and portfolio convergence

CV import remains responsible for upload gates, ClamAV, parsing, local extraction and document retention.
Portfolio import remains responsible for source validation and re-import fingerprints. Both may later
emit the shared profile-suggestion DTO, but their existing provenance and security rules remain in force.
The user must review all imported suggestions through the same apply transaction.

## Proposed Server Action contracts

| Operation         | Input                                          | Result                                   |
| ----------------- | ---------------------------------------------- | ---------------------------------------- |
| Start/resume      | method: manual or ai                           | owner-scoped session DTO                 |
| Save step         | session id, section, values, idempotency key   | saved section or field errors            |
| Send message      | session id, content, idempotency key           | turn id and pending status               |
| Read session      | session id                                     | bounded session, progress and turn state |
| List suggestions  | session id and cursor                          | bounded suggestion list                  |
| Review suggestion | suggestion id, decision, optional edited value | updated suggestion DTO                   |
| Apply suggestions | session id, suggestion ids, idempotency key    | applied ids, conflicts and revision      |
| Pause/complete    | session id                                     | terminal or resumable session DTO        |
| Delete session    | session id and idempotency key                 | deleted confirmation                     |

Every input is a strict Zod object. The session user comes from requireUser, and every repository query
includes the owner in SQL. Malformed, foreign and missing identifiers return the same not-found result.
Provider errors are fixed codes such as provider_unavailable, rate_limited, invalid_output,
privacy_consent_required and enqueue_failed; provider text is never returned.

## Migration proposal

Migration `0026_mean_fat_cobra.sql` was generated and applied to the local development database after a
recoverable backup. It is additive and contains:

1. Add candidate_profile.revision with a safe default and non-negative check.
2. Add the expanded profile tables described above.
3. Add onboarding session, message, turn and suggestion tables with owner-scoped foreign keys.
4. Add indexes for owner/status/time, session sequence and pending suggestion reads.
5. Add unique constraints for active sessions, idempotency keys, normalized skills, certificate identity
   and per-user normalized links.
6. Add audit event names only after event payloads are fixed and content-free.

Rollback is schema rollback only: stop the feature, leave additive tables unused, and preserve existing
profile rows. Destructive removal requires a separate approved migration after deletion verification.

## Privacy and threat assessment

| Threat                                                  | Control                                                                                                        | Release gate                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Cloud provider receives candidate data without approval | Separate onboarding gateway, provider allowlist, consent record and boundary tests                             | Privacy approval and synthetic-data tests       |
| Prompt injection changes application behavior           | Delimited user text; no tools, URLs, code or SQL; deterministic application logic                              | Injection holdout has zero unauthorized effects |
| Model invents qualifications                            | Evidence checked against source text; unsupported facts rejected                                               | Unsupported confirmed facts = 0                 |
| Foreign user reads or applies suggestions               | Owner-scoped repositories and composite ownership checks                                                       | Cross-user integration tests = 0                |
| Duplicate or replayed apply                             | Idempotency key, conditional claims, profile lock and revision                                                 | Retry/concurrency tests = 0 duplicates          |
| Deleted conversation is persisted by a worker           | Conditional terminal update after reload; deleted session is a no-op                                           | Delete-during-processing test passes            |
| CV malware bypasses onboarding                          | CV remains behind the existing upload, scan and parse pipeline                                                 | Existing CV security suite remains green        |
| Logs expose sensitive content                           | Existing allowlist logger; no message, prompt, evidence or model-output fields                                 | Log inspection and automated field tests        |
| Backups retain deleted data                             | Document backup window and restore re-deletion procedure                                                       | Public-release checklist completed              |
| Database compromise exposes conversation text           | Database/transport encryption, least privilege and threat assessment; application encryption requires approval | Deployment review complete                      |

## Account deletion design

Account deletion is required before public release. The request enters a terminal deleting state, blocks
new sessions and profile writes, cancels or tombstones owner-scoped queue work, removes onboarding and
profile rows through cascades, and schedules deletion of private CV objects. A storage failure keeps a
retryable deletion record and alerts an operator without retaining readable content in logs. A
reconciliation job finds orphaned CV objects by opaque key and deletes them.

Deletion is not reported complete until active database rows and storage objects are gone. The UI explains
that encrypted backups expire according to the documented retention window.

## Release 1A–1F implementation plan

### Phase 1A — contracts and boundaries

Objective: freeze schemas, module boundaries, privacy policy and test fixtures.

Dependencies: approval of ADRs 0021–0026 and the cloud-data decision.

Files: candidate-onboarding module, AI policy port, audit events, boundary tests and testing documentation.

Tasks: add pure state machines, strict DTOs, provider-policy ports, error codes, idempotency types and
synthetic evaluation fixtures.

Acceptance: no database or provider calls from pure domain code; boundary tests define the new import graph.
Effort: 3–4 days. Risk: unresolved cloud policy blocks the gateway contract.

### Phase 1B — expanded profile and revision

Objective: add optional profile fields and one profile-wide revision invariant.

Dependencies: migration approval and transaction-capable candidate-profile repositories.

Files: candidate-profile schema, new profile submodules, services, completeness, integration tests and a
proposed Drizzle migration.

Tasks: implement tables, validation, duplicate keys, revision increments and transactional batch ports.

Acceptance: existing profiles load unchanged; every existing mutation increments revision; new fields are
owner-scoped, bounded and optional.
Effort: 5–7 days. Risk: an untested mutation path can bypass revision tracking.

### Phase 1C — session and manual onboarding

Objective: deliver optional, resumable manual onboarding before AI processing.

Dependencies: 1A and 1B.

Files: candidate-onboarding module, onboarding route, profile navigation and E2E tests.

Tasks: session repository, section progress, pause/resume/skip/delete, mobile UI and accessibility states.

Acceptance: a user can leave and resume; partial steps cannot corrupt profile data; manual fallback works
without provider configuration.
Effort: 5–7 days. Risk: duplicated forms must continue using profile schemas.

### Phase 1D — AI turns and review suggestions

Objective: add queued AI conversation and grounded suggestions without direct profile writes.

Dependencies: 1A–1C, provider approval and consent wording.

Files: onboarding gateway, worker wiring, prompt/schema/grounding modules, turn tests and fake-provider E2E.

Tasks: consent gate, queue recovery, strict discriminated output, evidence checks, conflict detection and
review cards.

Acceptance: provider failure returns manual fallback; malformed output creates no suggestion; real candidate
data is not used in automated tests; no AI path can import profile write repositories.
Effort: 7–10 days. Risk: cloud approval, latency and evidence recall.

### Phase 1E — atomic confirmation and import convergence

Objective: apply confirmed suggestions transactionally and adapt CV/portfolio results.

Dependencies: 1B and 1D.

Files: candidate-profile transaction service, onboarding application layer, CV and portfolio adapters,
repository and integration tests.

Tasks: lock profile, check revision, validate edited values, apply all changes, write provenance/audit,
rollback on failure and use the shared apply path for CV/portfolio review.

Acceptance: partial batches never commit; stale suggestions are re-reviewed; retries are idempotent;
existing CV and portfolio security tests remain green.
Effort: 5–8 days. Risk: transaction boundaries span multiple repositories.

### Phase 1F — release verification and public-release gates

Objective: complete one coordinated Release 1 verification pass.

Dependencies: 1A–1E, production validation of the implemented account-deletion flow, privacy approval
and deployment threat review.

Files: unit, integration and E2E suites, security, testing, deployment and progress documentation.

Tasks: security evaluation, mobile and screen-reader pass, deletion/recovery drill, synthetic AI holdout and
provider-failure exercise.

Acceptance: all approved release gates pass; the account-deletion flow covers database, queues, storage and the
documented backup limitation; no feature is described as complete before evidence is recorded.
Effort: 5–7 days. Risk: real-provider and production-storage validation require owner approval.
