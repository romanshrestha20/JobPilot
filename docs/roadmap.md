# Roadmap

The product plan: what JobPilot is for, which features belong to it, and in what order they are built.
Adopted 2026-11-02. This file says what is **wanted**; `docs/progress.md` says what **exists**. If they
disagree about the current state, the code and `docs/progress.md` are right. Rules in `AGENTS.md` and
`docs/security.md` win over anything here: a feature listed below is built only in a form those rules
allow.

## Purpose

Help job seekers keep a profile, collect suitable jobs, understand each job's requirements, see how well
they fit, and prepare stronger applications.

**Product principle.** Every AI recommendation is based on the user's actual profile and the
requirements of the specific job, and JobPilot explains why it recommends something instead of only
generating content. In practice: no claim without candidate evidence (grounding), no score without a
breakdown, and no recommendation without the facts it came from.

## Current phase

**Current work: P1 foundation and release acceptance.** The original and expanded P0 capabilities and
the P1 foundation work are implemented. Automated verification is green for the current targeted
baseline, while human, provider, production and accessibility acceptance remains open as recorded in
`docs/progress.md`. Expanded profile persistence, manual onboarding and AI onboarding contracts/UI are
implemented locally; candidate-data AI execution remains fail-closed and gated.

### Status by category

| Category               | Status                           | Meaning                                                                                                                                                                          |
| ---------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Implementation         | Complete for current P0/P1 scope | Core profile, jobs, analysis, matching, drafts, CV import, onboarding, discovery, dashboard and organization code exists. No P2 work is authorized.                              |
| Automated verification | Targeted closure verified        | Typecheck, lint, unit/integration baselines and the production-build onboarding browser path are covered; the latest onboarding run passed 5/5.                                  |
| Production acceptance  | Open / owner-gated               | Real OAuth callbacks, approved job-source terms, production storage/scanner, real Gemini/Groq evaluation, privacy approval, deployment and accessibility review remain required. |

### Owner-only release checklist

- Configure and verify Google and LinkedIn OAuth clients and exact HTTPS callback URLs; complete one
  real sign-in, link and unlink round trip for each enabled provider.
- Confirm Greenhouse, Lever, Arbeitnow and Remotive API terms for the intended use before enabling any
  source in `JOB_IMPORT_SOURCES` or `JOB_DISCOVERY_PROVIDERS`.
- Configure Gemini credentials/model and, if desired, Groq credentials/model; verify provider privacy,
  retention, budget and terms. Keep `CANDIDATE_CLOUD_AI_APPROVED=false` and all candidate routes
  disabled until the documented privacy and owner-approval gates are complete.
- Validate production private storage create/read/delete, ClamAV scanning, explicit migrations,
  backups/restore, HTTPS, trusted-proxy configuration, worker recovery and rollback.
- Run approved real-provider quality, latency, cost and reliability evaluations using synthetic data
  only, then record the selected models and results.
- Complete human accessibility, mobile, deployment smoke and production acceptance checks. Do not
  enable automatic applications, external messages or candidate-data cloud processing without the
  applicable explicit approval.

P0 is done when a user can build a complete profile, collect and organise jobs, understand each job's
extracted requirements, see an explainable, evidence-based match, get CVs and letters that use only
verified profile evidence, and manage the whole application lifecycle, on desktop and mobile, with
accessibility, security and automated tests passing and a verified production deployment.

**Expanded P0 (owner, 2026-12-03).** P0 also includes four capabilities moved forward from P1:
Google sign-in with explicit account linking (ADR 0016), CV upload with private storage, ClamAV
scanning and local-model extraction into reviewable suggestions (ADR 0017), LinkedIn sign-in with only
the identity data LinkedIn permits (ADR 0019), and job import from a pasted link through the
Greenhouse and Lever public APIs only (ADR 0018). P0 is complete only when all original P0
requirements are complete and human-validated, and these four are secure, tested and documented:
uploads private, validated, scanned, deletable and isolated per user; extraction local, gated by the
user's consent and never auto-verified; LinkedIn professional-history import not offered; URL import
limited to approved sources with SSRF safeguards; Gemini still primary for job extraction, Gemini
drafting and Gemini CV extraction disabled, Ollama available for drafts and CV extraction.

Status of the expanded P0 (2026-12-03; details in `docs/progress.md`):

- **Implemented and automated-stabilized:** all four capabilities, with owner acceptance and real
  provider/deployment checks still open.
- **Blocked on the owner:** real sign-in and linking with Google and LinkedIn; the Greenhouse and Lever
  terms check (both sources stay off until then); Cloudinary create permission and a real CV through a
  real local model; production deployment and accessibility validation.
- **Disabled on purpose:** Gemini CV extraction and Gemini drafting (ADR 0020); LinkedIn
  professional-history import (ADR 0019); every job source other than Greenhouse and Lever.
- **Original P0 work still open** is unchanged by this: the "Next" list in `docs/progress.md`.

**P1 implementation scope (owner, 2026-12-13).** P1 is being delivered as four workstreams:
portfolio import (GitHub first, review before profile writes, provenance and safe re-import),
additional job integrations (a normalized provider layer with Finland-first sources), dashboard and
insights, and search/organization tools (saved searches, tags, bulk actions, export and freshness).

**Next milestone: P0/P1 owner and release acceptance.** Intelligent Candidate Onboarding and Profile
Assistant implementation, reviewable suggestions, transactional profile revision and CV/portfolio
confirmation convergence are present. Remaining work is acceptance-only: real OAuth and storage/scanner
checks, approved discovery terms, production/deployment validation, human accessibility review and
separate privacy/provider approval before Gemini or Groq receives candidate data.

## Phases

| Phase | Features                                                                                                                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0    | Candidate profile, job collection, job analysis, matching, application drafts, tracking; Google and LinkedIn sign-in, CV import, job URL import (expanded 2026-12-03) |
| P1    | Portfolio import, more job sources, dashboard                                                                                                                         |
| P2    | Career development, interview preparation, notifications                                                                                                              |
| P3    | Advanced recommendations, application analytics                                                                                                                       |

## Features

Status as of 2026-11-09, from the code. "Exists" lists what is built; "Wanted" what the plan adds.
Whether a built feature is finished, measured or waiting for a migration is in `docs/progress.md`.

### 1. Candidate profile (P0, including CV import since 2026-12-03; portfolio import P1)

- **Exists:** headline, summary, location, years of experience, languages, work modes; up to 50 skills
  with level, years and evidence; experience, education and project entries with skills linked to
  experience and projects, and a completeness checklist
  ([ADR 0008](decisions/0008-structured-candidate-profile.md), accepted; migrations `0014` and `0015`
  not applied outside the test database).
- **Wanted:** achievements; certifications; GitHub, LinkedIn and portfolio links; technical and soft
  skills.
- **P0 (expanded 2026-12-03):** CV upload with local extraction ([ADR 0017](decisions/0017-cv-ingestion-and-extraction.md)).
  Extracted values are suggestions the user reviews; they never become verified profile data on their
  own. LinkedIn is sign-in only ([ADR 0019](decisions/0019-linkedin-integration-boundaries.md)).
- **P1:** portfolio import.

### 2. Job collection (P0, including URL import since 2026-12-03; discovery P1)

- **Exists:** manual add, edit, delete; list with pagination, status, follow-up-due, closing-soon and
  text filters; application deadlines; a category per job; filters by company, location and category
  with counts; a duplicate warning (same link, or same title and company) with "Save anyway"
  (migration `0016`).
- **P0, constrained ([ADR 0018](decisions/0018-job-url-import-and-ssrf.md)):** import from a pasted
  Greenhouse or Lever link through their public job APIs, each source off until the owner confirms its
  terms. The pasted link itself is never fetched; other sites get "not supported yet". More sources
  are P1, each needing a public API whose terms permit it (`AGENTS.md`: no scraping).
- **P1:** the approved public discovery provider layer currently includes opt-in Arbeitnow and Remotive
  adapters; results are reviewed before saving and retain source provenance. Remotive results preserve
  the required source link and attribution. Additional providers must pass the same public-API and
  terms review.

### 3. Job analysis (exists)

Requirement extraction with grounding, `skills-v1` dictionary, queue, quota. Gemini is the primary
extraction provider (ADR 0015, 2026-12-01), with the user's confirmation per request; Ollama remains an
option. Required and preferred
skills, minimum years, languages, work mode and locations; since schema v2 (2026-11-19) also education,
experience and responsibilities as the posting's own sentences, keyword counts computed in code, and an
"In short" explanation written by code from the grounded result. Wanted: a larger skill dictionary
(it also changes draft grounding, so it needs its own measurement).

### 4. Matching (exists)

Deterministic `match-v1` with breakdown, matched, partial and missing skills. It also has a code-written
explanation built from the breakdown, and improvement suggestions built from missing and undescribed
skills. Each suggestion has an estimated score if applied, computed by re-scoring a copy of the profile
(2026-11-25, `docs/ai-architecture.md` section 7.9).

### 5. Application assistant (foundation exists)

Tailored CV text and cover letters from a verified-local model, grounded per sentence, user edits kept,
out-of-date flag. Experience and project entries are used in drafts (ADR 0008 phase 1b: implemented
and measured on holdout 5, not complete; `docs/progress.md`). Wanted: better drafts for thin profiles.

### 6. Application tracking (exists)

Status, applied and follow-up dates, notes, status history. Statuses today: Saved, Applied,
Interviewing, Offered, Rejected, Withdrawn. The plan suggests Interested, Preparing, Applied, Interview,
Assessment, Offer, Rejected, Withdrawn; changing the list is a migration and needs a decision (the
owner chose to keep the six statuses). Interviews are their own records (2026-12-01, migration `0018`):
date, kind (screening, technical, behavioural, assessment, final, other), that round's result and
private notes. The application's final outcome is the status (Offered, Rejected, Withdrawn) and its
history.

### 7. Career development (P2)

Skill gaps, courses, portfolio projects, certifications, learning plans, skill progress, career paths.

### 8. Interview preparation (P2)

Job-specific, technical and behavioural questions, STAR answer help, mock interviews, answer feedback,
preparation progress.

### 9. Dashboard and insights (P1; analytics P3)

Saved jobs, applications, interviews, pending follow-ups, success rate, most requested skills, weekly
activity, recommended next actions.

### 10. Notifications and reminders (P2)

Follow-up, interview and deadline reminders; new-match and saved-search alerts; status updates.
Reminders run as pg-boss jobs. Nothing is sent outside the app without explicit user approval.

## Constraints on later phases

- **Profile data and models.** Today only `job-drafts` may send profile fields to a model. Any P2 feature
  that needs them (career development, interview practice, answer feedback) needs an ADR extending the
  allowlist (`docs/security.md`), a verified-local model, and an evaluation before shipping.
- **Automated discovery (P1/P3)** uses public APIs only, runs as queued work when automated, and never applies or sends
  anything on the user's behalf.
- **Explanations** come from computed facts (score breakdown, extracted requirements, profile evidence),
  never from a model's unsupported judgement.
