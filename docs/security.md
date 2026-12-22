# Security

Scope: authentication hardening (with Google and LinkedIn sign-in and account linking), job data handling and job import from approved APIs, CV upload and extraction, and the AI job analysis, match and draft features (see "AI features"). Planned areas are not covered until they are implemented.

The Intelligent Candidate Onboarding and Profile Assistant is proposed only. Its threat model and
controls are specified in `docs/features/candidate-onboarding.md` and proposed ADRs 0021–0026; these
controls are not production claims until implementation and testing are complete.

### Candidate-data AI authorization

Candidate-data tasks are classified independently from public job analysis. Each task requires a
matching provider, task purpose and routing-policy version in the durable `ai_consent` record. Workers
reload that record by owner immediately before reading candidate data; a revoked, missing or stale
record ends the task without obtaining a gateway. Cloud processing additionally requires the explicit
`CANDIDATE_CLOUD_AI_APPROVED=true` deployment gate. Local Ollama compatibility is test/development-only
(`LOCAL_CANDIDATE_AI_ENABLED=true`) and production startup rejects it. The default route is disabled,
so manual profile and CV workflows remain available with a clear unavailable state for AI features.

Authentication uses Better Auth. Do not add custom session or password handling. Authorization and ownership rules live in `src/lib/authz.ts`, `src/lib/api-auth.ts` and `src/features/identity/server.ts`; the proxy is an optimistic redirect only.

Google and LinkedIn sign-in are optional (ADR 0016, 0019). Each is enabled only when its complete
server-only credential pair passes environment validation (`GOOGLE_CLIENT_ID`/`_SECRET`,
`LINKEDIN_CLIENT_ID`/`_SECRET`); the browser receives only which providers are available. Better Auth
owns the callbacks (`/api/auth/callback/google`, `/api/auth/callback/linkedin`), state, PKCE (Google)
and the Google ID-token checks (issuer, audience, signature, age). Register the exact callback
`${BETTER_AUTH_URL}/api/auth/callback/<provider>` with each provider (local development:
`http://localhost:3002/...`). Only `openid email profile` is requested; no Drive, Gmail, Contacts or
LinkedIn member data. The UI passes only the validated relative `?next=` as the callback URL, and a
failed sign-in returns to `/sign-in?error=<code>`, where only codes from a fixed list
(`src/components/auth/oauth-errors.ts`) get a message and anything else gets a generic one.

**Account linking (ADR 0016).** An external identity is keyed by `(provider_id, account_id)`, the
provider's subject, never by e-mail. Implicit linking is off (`disableImplicitLinking`): a provider
sign-in whose e-mail matches an existing user is refused and links nothing; the user connects the
provider from `/account` after signing in. Linking (`/link-social`) and unlinking need a session
younger than 10 minutes (`linkFreshnessGuard`, `session.freshAge`); the provider's e-mail must match
and be verified; linking never changes the user's name or e-mail; the last sign-in method cannot be
removed. **No provider token is stored:** `databaseHooks` null the access, refresh and ID tokens on
every `account` write (`withoutProviderTokens`), with `encryptOAuthTokens` as a second layer, and the
provider's picture is not stored. Linking and unlinking write `audit_event` rows (provider and user
id only). Tests: `src/lib/auth-linking.test.ts` (Better Auth in memory with a mocked Google ID token
and a stubbed LinkedIn token endpoint: no merge by e-mail, with a control showing the default would
merge; no tokens at rest; fresh-session rule; last-method rule; denied consent, forged, missing,
cookie-less and replayed state refused before any code exchange). A real round trip with Google or
LinkedIn needs the owner's OAuth clients and is not run in CI.

**Limits.** A user who loses access to their only provider has no self-service recovery; there is no
"set a password" flow for a provider-only account yet.

## Threat model of the expanded P0 (2026-12-03)

| Surface          | Threat                                                         | Response (where)                                                                                                                                                 |
| ---------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OAuth callbacks  | login CSRF, code injection, replay, account takeover by e-mail | state bound to a cookie and used once, PKCE (Google), ID-token checks (Better Auth); no implicit linking; fresh session to link (ADR 0016)                       |
| OAuth callbacks  | provider error text reflected into the page                    | only fixed codes get a message (`oauth-errors.ts`); the code itself is never shown                                                                               |
| Uploads          | oversized or slow bodies, forged type, other users' files      | `Content-Length` and a capped read, magic-byte check, bounded parser/storage reads, owner in every `WHERE`, non-guessable keys, no download route                |
| Uploads          | malware                                                        | ClamAV before any parsing; scanner down means `scan_unavailable`, never a skipped scan (`malware-scan.ts`)                                                       |
| Parsers          | zip bombs, XXE, encrypted or huge PDFs, parser exploits        | bounded ZIP reader, no DTD or entities, page and text caps, pdf.js in a worker thread with a heap limit and a timeout (`cv-import/parsing`)                      |
| Model output     | prompt injection in a CV, invented qualifications              | strict schema, size caps, grounding in the CV text, suggestions only, applied by the user through normal validation (ADR 0017, 0020)                             |
| Background jobs  | duplicate work, stuck jobs, payload leaks                      | ids-only payloads, conditional state transitions, bounded retries, recovery sweep; an apply is claimed once                                                      |
| Job URL adapters | SSRF, DNS rebinding, redirects, scraping                       | the pasted link is never fetched; fixed hosts built from validated ids; public-address check on the pinned IP; no redirects; size, time and type caps (ADR 0018) |
| Logs and audit   | PII or content in logs                                         | allowlisted log fields; audit rows hold event, user, subject id and provider only                                                                                |

## Trusted origins

Configured in `src/lib/auth.ts` through `resolveTrustedOrigins` (`src/lib/auth-config.ts`).

- Always trusted: the origin of `BETTER_AUTH_URL`.
- Optional extras: `BETTER_AUTH_TRUSTED_ORIGINS`, comma-separated. Each entry must be a bare `http(s)` origin. Wildcards, paths, credentials and other schemes make startup fail.
- Nothing is added implicitly. A production `BETTER_AUTH_URL` does not trust `localhost`, and `localhost` and `127.0.0.1` are different origins.
- `advanced.disableOriginCheck` and `advanced.disableCSRFCheck` are set to `false` explicitly. Better Auth skips the origin check by default when it detects a test runtime, so never rely on the default.

Development origin: `pnpm dev` runs on port 3002 and `.env` must say `BETTER_AUTH_URL=http://localhost:3002`. Opening the app via another host or port makes auth POSTs fail with 403; change the config, do not widen trust.

## Rate limits

Configured as `authRateLimit` in `src/lib/auth-config.ts`. Enabled in every environment (Better Auth enables it only in production by default).

| Scope                                 | Limit                          |
| ------------------------------------- | ------------------------------ |
| `POST /api/auth/sign-in/email`        | 5 requests / 60 s per client   |
| `POST /api/auth/sign-up/email`        | 5 requests / 60 s per client   |
| All other auth endpoints              | 100 requests / 10 s per client |
| Password recovery (not enabled today) | Better Auth built-in: 3 / 60 s |

The key is client IP plus path. Exceeding a limit returns HTTP 429 with an `X-Retry-After` header.

### Storage and client address

Counters live in PostgreSQL (`rate_limit` table, migration `0010`), so every application instance and every restart sees the same counts. Better Auth checks and increments a counter with one conditional `UPDATE` (the key is unique), so simultaneous requests cannot all pass a stale read. Tested against PostgreSQL, including two instances and 30 simultaneous requests (`src/lib/auth-rate-limit.integration.test.ts`).

The `rate_limit` rows hold a client address and a path with a count and a time. They never hold credentials, e-mail addresses or request bodies. Better Auth deletes expired rows when a window rolls over.

**Required runtime database permissions.** The role the web application connects with needs `SELECT`, `INSERT`, `UPDATE` and `DELETE` on `rate_limit`. The migration role needs `CREATE`. If the table is missing or not writable, authentication requests fail (500) instead of going unlimited. Apply migration `0010` before deploying this version. Rollback: `DROP TABLE rate_limit;` (counters only, no user data). Separating runtime and migration roles is tracked separately (F14).

**Client address.** `AUTH_TRUSTED_PROXIES` is a comma-separated list of IP addresses or CIDR ranges (`10.0.0.0/8`, `fd00::/8`, `203.0.113.7`). A malformed entry, or a range wider than /8 (for example `0.0.0.0/1` or `::/0`), stops startup: a client whose address fell inside such a range would be taken for a proxy.

| Configuration                | What identifies a client                                                                                       | Trade-off                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `AUTH_TRUSTED_PROXIES` unset | Nobody. No forwarding header is read; all clients share one bucket per path (`no-trusted-ip`).                 | Cannot be spoofed, but one client can use up the 5 sign-in / 60 s allowance for everyone (denial of service). |
| `AUTH_TRUSTED_PROXIES` set   | `X-Forwarded-For` is read from the right, skipping the trusted proxies; the first other address is the client. | Per-client limits. Entries a client adds on the left are ignored.                                             |

Deployment requirements when it is set:

- The application must be reachable **only** through the listed proxies (firewall or private network). The application cannot see the connection's own address, so a client that reaches it directly could send any `X-Forwarded-For` and choose its own bucket.
- The proxy must **append** the address it saw to `X-Forwarded-For` (or replace the header). Proxies that pass the client's header through unchanged are not sufficient. If the proxy chain has several hops, list every one of them.
- If every address in the header is a trusted proxy, no client can be determined and the request falls into the shared bucket.
- IPv6 clients are limited per /64 (Better Auth default), and IPv4-mapped addresses count as their IPv4 address.
- In development and test the address resolves to localhost when none is found.

### Limitations

- **Per IP only.** There is no per-account throttle (a distributed attack on one account is not limited); out of scope here.
- **Shared bucket without trusted proxies**, as above.
- **Not verified:** behaviour behind a real reverse proxy or load balancer, and with HTTPS in a real deployment. The header handling is tested with simulated headers only.
- **Database load:** each authentication request reads and writes one row. At the current scale this is negligible.

## Post sign-in redirects (`?next=`)

One shared rule, `safeNextPath` in `src/lib/safe-redirect.ts`, used by the proxy and the sign-in and sign-up pages.

- Accepts only a relative path starting with a single `/`, at most 512 characters.
- Rejects absolute URLs, `//host`, backslashes, control characters, malformed values, `/sign-in`, `/sign-up` and `/api` (no redirect loops, no raw API targets), and anything whose normalized form is protocol-relative (for example `/.//host`).
- The result is rebuilt from the parsed URL, never returned from the raw input. Anything rejected becomes `/`.
- The proxy keeps the query string when it sends an unauthenticated visitor to `/sign-in?next=…`, so avoid putting secrets in query strings of protected pages.

## Job intake data

- Saved jobs (`job_posting`) are owned by one user. Every list, read, update and delete query puts the session user's id in the SQL `WHERE` clause; there is no lookup by job id alone. A missing job, someone else's job and a malformed id all render the same not-found page with the same HTTP status. That status is 200, not 404, because the lookup runs inside a Suspense boundary (Cache Components) after the response has started streaming; the page is not indexable and reveals nothing about which ids exist.
- Input is validated with a strict Zod schema (unknown keys such as `id` and `userId` are rejected). An edit is a single `UPDATE … WHERE id = ? AND user_id = ?` that never sets `id`, `user_id` or `created_at` (`updated_at` is set by the database). A non-owner gets the same not-found answer whether the submitted values are valid or not. The database repeats the length, non-blank and `http(s)` source-URL rules as CHECK constraints.
- Application status is a text column restricted by a CHECK constraint to `saved`, `applied`, `interviewing`, `offered`, `rejected`, `withdrawn` (default `saved`). It changes only through a dedicated action (`UPDATE … WHERE id = ? AND user_id = ?`), never through the create or edit forms, whose strict schemas reject a `status` field. Every real change is also written to `application_event` (from, to, time) in the same transaction, with the row locked first, so the history matches the stored status even under simultaneous changes.
- Notes, interviews, dates and the status history belong to the job's owner. `application_note`, `application_interview` and `application_event` have a composite foreign key `(job_id, user_id)` to `job_posting`, so the database itself rejects a note or event that names someone else's job, and the repository puts the session user in every query. A malformed, missing or foreign job or note id is indistinguishable (404; delete is a no-op). Notes are plain text (rendered by React, never as HTML), limited to 4,000 characters and 100 per job (checked under a row lock so simultaneous requests cannot exceed it); they contain no CV data and are never sent to an AI provider or queued. Interview records (migration `0018`) follow the same rules: a malformed, missing or foreign interview id is a 404, the kind and result come from fixed lists, notes are plain text of at most 2,000 characters without control characters, at most 30 per job (row lock), and none of it is sent to a model or queued; every rule is repeated as a CHECK constraint. Dates are real calendar days from 2000 to 2100 (validated, and repeated as CHECK constraints). The job search term is matched with `ILIKE` after its wildcards (`%`, `_`, `\`) are escaped, is limited to 100 characters, and is passed as a bound parameter. "Follow-up due" compares with the database's `current_date` (UTC), so around midnight it can differ by a day from the user's local date.
- Job descriptions and links are untrusted. They are rendered as plain text (never as HTML), and the source link is only `http(s)`, opened with `rel="noopener noreferrer nofollow"`. The app never fetches the link; job import calls only the approved source APIs built from a parsed link (see "Job import from a link").
- A job's category (single line, at most 60 characters) and application deadline (a calendar day, 2000 to 2100) follow the same rules: strict Zod, CHECK constraints, plain-text rendering. Neither is in the drafting or extraction allowlists, so neither reaches a model. The company, location and category filters compare `lower(btrim(column))` with a bound parameter (no pattern matching), and their option lists are the owner's own values (`WHERE user_id = ?`, at most 50 each). The duplicate warning compares only the owner's jobs: a bounded scan (200 newest rows whose company contains the normalized company or whose link has the same host, wildcards escaped) and an exact comparison in code (`duplicates.ts`). It parses the link with `URL` and never requests it. It is a warning, not a constraint: two simultaneous saves can both pass it.

## Candidate skills

- Experience, education and project entries (`candidate_experience`, `candidate_education`, `candidate_project`, ADR 0008) follow the same rules as skills: owned by one user, removed with the user, the owner in every SQL `WHERE`, strict Zod input (`id` and `userId` from a form are never forwarded), CHECK constraints repeating the limits, and a per-user advisory lock for the caps (30, 10, 30). A missing, someone else's and a malformed entry id are indistinguishable. Their text is never logged. A project link is `http(s)` only (Zod and a CHECK), rendered as plain text inside a link with `rel="noopener noreferrer nofollow"`, and never fetched by the server. **What reaches a model (phase 1b, an allowlist change on purpose):** `DraftProfile` (`reader.ts`) reads roles and each project's name, months, `contribution` and linked skills, never a project's description or link and nothing from education; `entries.integration.test.ts` asserts this with canaries, and `domain/work-facts.test.ts` asserts `buildModelInput` drops those fields even if a source carried them. Skill links (`candidate_experience_skill`, `candidate_project_skill`) carry composite foreign keys to both the entry and the skill with `user_id`, so a link cannot join two users' rows; the repository links only skill ids the owner holds and drops the rest silently.
- Skills (`candidate_skill`) are owned by one user and removed with the user (`ON DELETE CASCADE`). Every list, add, edit and remove puts the session user's id in the SQL `WHERE` clause or `INSERT`; there is no lookup by skill id alone. A missing, someone else's and a malformed skill id are indistinguishable (edit reports "no longer exists", remove does nothing).
- Input is validated with a strict Zod schema: `id`, `userId`, `skillKey`, timestamps and unknown keys are rejected, the canonical key is computed on the server, and control and invisible formatting characters are refused. The database repeats the length, trimmed, level and year-range rules as CHECK constraints.
- The 50-skill limit and the duplicate rule are enforced in the application inside a transaction that holds a per-user advisory lock, so simultaneous requests cannot exceed them; `UNIQUE (user_id, skill_key)` backs the duplicate rule. Evidence text can describe real work, so it is treated as personal data: it is rendered as plain text, never logged, and sent to a model only by job drafts, to a verified-local Ollama (see "Job drafts").

## CV import (ADR 0017)

The second use of candidate data by a model, under the same rule as drafts: the verified-local Ollama
only (`createLocalCvGateway`), no Gemini path, and the stored provider must be `ollama`.

- **Upload** (`POST /api/cv-documents`, a route handler): session (`withUser`), exact `Origin` match
  against the trusted origins (route handlers get no Server Action origin check), declared
  `Content-Length` at most 5 MB plus envelope, the body read with a hard cap, an unticked consent box
  (`consent=yes`, time stored), and the file gate: extension, declared type and first bytes must all
  say PDF or all say DOCX. There is no product-level stored-CV or daily-upload quota for now; bounded
  byte/page/text limits remain safety controls, and the answer carries fixed messages only.
- **Storage** (`src/lib/storage`): generated keys `cv/{userId}/{documentId}` (the user's file name is
  display text only), `local` (development and tests; files `0600`; refused in production), `s3`
  (private bucket, SigV4 signed in code) or Cloudinary `raw/authenticated` assets accessed through
  server-generated signed URLs. Credentials are server-only, redirects are refused and originals are
  never served back directly to the browser.
- **Worker order** (`process-document.ts`): claim as owner → read file → **ClamAV `INSTREAM` scan**
  before any parser (infected: file deleted at once, `rejected`; scanner down: retried, then failed
  closed) → local-only gateway obtained before any text exists → parse → one model call → Zod →
  grounding in code → suggestions stored. `CV_SCANNER=none` is refused in production.
- **Parsing limits:** PDF in a `worker_threads` thread (128 MB heap, 20 s, pdf.js with
  `isEvalSupported: false`, no fonts), at most 10 pages and 20 000 characters; DOCX through a small
  ZIP reader (no ZIP64, no encrypted entries, at most 200 entries, `word/document.xml` inflated with a
  5 MB cap; a DOCTYPE or ENTITY declaration is refused). Tests include a zip bomb, an entity
  declaration, an encrypted archive and a truncated file.
- **Grounding:** a suggestion is kept only if it appears in the CV text; a summary only if every
  sentence does; a month only if its year does. Contact details are not asked for.
- **Review:** suggestions are unticked and editable; only ticked items are applied, each through the
  candidate-profile use case and validation, and only positions that were suggested are read
  (`review-input.ts`). The CV module imports no other feature (`boundary.test.ts`).
- **Retention and deletion:** a rejected or failed document's file and text are deleted at once;
  `purge_after` is 30 days after the CV became ready, reset to 30 days after review; the worker's
  sweep deletes the file, then the row (text and suggestions). User deletion deletes the file first,
  then the row, so a storage failure leaves nothing half-deleted. Audit: `cv.uploaded`, `cv.ready`,
  `cv.rejected`, `cv.applied`, `cv.dismissed`, `cv.deleted`, `cv.purged`.
- **Logs:** ids, codes and counts only (`cvId` was added to the allowlist); never the file name,
  text, prompt or answer (tested with markers).

**Account deletion (ADR 0025).** The account page requires a recent sign-in and an explicit `DELETE`
confirmation. The request immediately marks the user `pending`, removes all sessions and blocks every
protected read. A pg-boss job is scheduled 14 days ahead. At the deadline the worker deletes private CV
objects first, then deletes the user row so all owned database rows cascade. It retains only an
irreversible SHA-256 email hash and lifecycle timestamps in `account_deletion_tombstone`; the original
email, name, provider identities, credentials, profile and application data are not retained. Storage
failure leaves the account pending and the queue retries. A recovery sweep re-enqueues due deletions.

## Job import from a link (ADR 0018)

- The pasted link is **never fetched**. `matchJobLink` parses it and accepts only Greenhouse
  (`boards.greenhouse.io`, `job-boards.greenhouse.io`) and Lever (`jobs.lever.co`,
  `jobs.eu.lever.co`) posting links whose slug and id pass strict patterns; the request goes to a
  fixed API URL built in code. Any other link: "This job source is not supported yet", no request.
- Each source is off until listed in `JOB_IMPORT_SOURCES` (empty by default).
- **Compliance record.** Greenhouse Job Board API and Lever Postings API: documented, unauthenticated
  read APIs for published postings, intended for building job sites (checked 2026-12-03 from their
  developer documentation). The current terms of service were not read in full; the owner confirms
  them before switching a source on.
- **Fetch hardening** (`src/lib/net/public-json-fetch.ts`): host allowlist, `https` on 443 only, no
  credentials or cookies, our own DNS lookup that refuses any non-public answer (private, loopback,
  link-local and metadata, CGNAT, multicast, reserved, IPv4-mapped) and connects to the checked
  address, no redirects, 8 s timeout, 1 MB streamed cap, `application/json` only, one request.
- **Untrusted content:** Zod-validated; HTML reduced to plain text in code (scripts, styles and
  comments removed, entities decoded last); a posting link from the API is kept only if it is https on
  the source's own host. Nothing is rendered as HTML.
- **Provenance:** the import fills the normal form; nothing is saved until the user submits it. The
  saved job keeps `import_source`/`imported_at` only with a valid HMAC proof for the same user and
  link, at most an hour old (a forged, replayed or edited one saves a manual job). 30 imports per
  user per hour (`audit_event`, failed requests counted).
- **Logs:** a refused link is logged as `job.import_refused` with `invalid_link`, `not_supported` or
  `rate_limited`; a failed request as `job.import_failed` with the fetch's own code (`host`,
  `resolution`, `blocked_address` for a non-public DNS answer, `status`, `not_found`, `too_large`,
  `type`, `timeout`, `network`, `json`). Never the link, the address or the posting.

## AI features

The AI gateway, the Ollama and demo providers, requirements extraction and grounding, owner-scoped persistence, the queue and worker, the requirements and match UI, and job drafts are implemented. This section is the contract these features must meet (`docs/ai-architecture.md` has the design). Update "Verification status" when an item is implemented and tested, and do not describe an item as done before then.

Which provider may see which data, in one place: [ADR 0020](decisions/0020-ai-provider-privacy-controls.md).

### Trust boundaries and who enforces what

| Boundary                 | Responsibility                                                                                     | Enforced by                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Browser to Server Action | Authentication, ownership of the job, input size, rate limits                                      | `requireUser()`, the user-scoped job read, counters in the action                  |
| Application to database  | Every query filtered by the owner; ownership also checked in SQL (composite foreign key)           | repository functions that always take `userId`                                     |
| Queue payload            | Carries ids only; never trusted as proof of ownership                                              | worker re-reads the row by `(analysisId, userId)` and the job through `job-intake` |
| Worker to AI gateway     | Sends only the job description; applies timeout; no secrets or personal data in prompts            | `src/lib/ai/` gateway                                                              |
| Gateway to application   | Model output is untrusted: schema-validated, bounded, grounded in the source text                  | Zod schema and grounding code in the domain layer                                  |
| Application to browser   | Everything from a job or a model is rendered as plain text; provider errors never leave the server | React escaping (no raw HTML), typed error codes                                    |

### Prompt injection

Job descriptions are written by third parties and are untrusted. They may contain text such as "ignore previous instructions" or requests for other output.

- The prompt marks the job text as data and tells the model to ignore instructions inside it. **This is a quality measure, not a control.**
- The real controls: the model has **no tools, no network access, no code or SQL execution and no access to other users' or the candidate's data**. Its only effect is the JSON it returns, which is validated, bounded and grounded. The worst outcome of a successful injection is a wrong or empty requirement list for that one job, shown with its source quotes.
- The model never receives anything an attacker could exfiltrate (no profile, no other jobs), and its output is never executed, evaluated, used as a URL, a file path, a query or a prompt for another model.
- Tests include injection strings in job text and assert that output is still schema-valid, bounded and grounded.
- Since schema v2 (2026-11-19), grounding also drops any skill or quoted item whose quote only touches lines that address the model ("ignore previous instructions", "you are now", a `SYSTEM:` line prefix, "list X as required skills") or that sit inside a fake boundary block (a line imitating the end of the job text, a closing tag, a code fence, up to a fake reopening), and any skill the posting names only to rule it out (`docs/ai-architecture.md` section 6, rule 6). This narrows what injected text in the posting can add. It is a word list, so differently phrased injections still get through, and grounding still proves only that the posting says something, not that it is honest. Education, experience and responsibility items are the posting's own sentences, rendered as plain text; the "In short" summary is written by code from the grounded result and quotes nothing.

### Untrusted model output

- Every response is parsed and validated against a strict Zod schema (unknown keys rejected, arrays and strings bounded) even when the provider claims to enforce a schema.
- Each extracted skill must carry a verbatim quote that appears in the job description; items that do not are dropped and counted. Nothing is invented on behalf of the job or the candidate.
- Unstated information stays `null` or empty. It is never filled with defaults.
- Only validated, grounded output is stored. Raw model text is not stored or logged; for malformed output only failing schema paths are kept.
- Scoring is deterministic code; the model cannot change a score.

### Privacy and data minimization

- The **requirements extraction** sends the **job description text** only (the extraction prompt takes no title, company or other field). The candidate profile, skills, location, CV text and any document are never sent by it. Matching runs locally in application code and stays deterministic and computed on read. The one exception, for job drafts, is described in "Job drafts" below.
- With `LLM_PROVIDER=ollama` inference runs on the operator's own Ollama host; no data leaves that machine unless the operator points `OLLAMA_URL` elsewhere, which then becomes a deployment and privacy decision.
- With `LLM_PROVIDER=gemini` (ADR 0011; the default since ADR 0015) the **job description** goes to Google's Gemini API, and nothing else: no profile field, title or company. Each request needs the user's explicit approval (a notice and an unticked, required box on every analyse, re-run and retry button), checked again on the server (`approval_required`) before any row is written. The run records `requested_provider`; the worker refuses to send a run to an external provider it was not approved for (`provider_changed`). Job postings can contain third-party personal data (a recruiter's name or e-mail); the user decides per run. Google's data terms for the account and region are the owner's to check (ADR 0012, criterion 1); that check matters most for the free tier.
- `GEMINI_API_KEY` is a server-only runtime secret: validated by `env-schema.ts`, passed explicitly to the provider, sent only in the `x-goog-api-key` header to Google's API host, never in a URL, a log line (the log allowlist drops it), an error, a result or a queue payload. Errors never echo it (tested).
- Job drafts never use Gemini: ADR 0012 (drafts on Gemini) is **Proposed and blocked** pending privacy approval, so candidate data still goes only to a verified-local Ollama (ADR 0004).
- Any other feature that sends profile data or documents to a model (an AI explanation, say) needs its own review, user-visible disclosure and this document updated first. Job drafts are the only approved exception.
- Analysis rows are owner-scoped, deleted with the job or the user (`ON DELETE CASCADE`), and contain no data the user did not already provide, apart from the extraction derived from it.
- Queue payloads contain ids only.

### Rate limits and abuse

Model calls are expensive and can be used to exhaust the host. Proposed limits, enforced in the Server Action and verified by tests:

- At most **one active run per job** (database partial unique index).
- A **cap per user of 20 runs in a rolling 24-hour window** (not a calendar day), counted from `job_analysis` rows; runs that failed with `enqueue_failed` do not count.
- The existing job description limit (20,000 characters) bounds the input; longer text is rejected rather than silently truncated.
- A bounded queue size and worker concurrency; a per-call timeout.
- Existing sign-in and sign-up limits are unchanged and unrelated.

Limits that rely on in-process memory do not protect multiple instances; these limits use the database for that reason.

### Log redaction

Allowed in logs and metrics: analysis id, job id, user id, provider, model name, prompt version, task name, latency, attempt number, outcome and failure code, and counts.

Never logged: job text, titles or companies from user data, model prompts or responses, quotes, profile data, tokens, secrets, or provider error bodies. Failures are reported to operators by code. Error messages shown to users are fixed strings chosen by code, never provider text.

### Database errors

Drizzle builds its error message from the SQL and every bound parameter (`Failed query: ... params: ...`), and the driver error underneath carries the failing row (`detail`). Here those are job descriptions, profile text, skill evidence, session tokens and password hashes, and several things print or store an error as it is. Each path below was reproduced with a synthetic marker before it was closed (the control tests in the files named under "Tests").

| Path                                                                                                                                        | What it exposed                                         | Closed by                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Repository error reaching Next.js (Server Actions, pages)                                                                                   | SQL, parameters, failing row                            | `guardRepository` in every repository factory                                         |
| pg-boss `job.output` (it stores the message and stack of the error a handler throws)                                                        | the same, persisted in the database                     | the worker handler throws `HandlerFailure` with a fixed message                       |
| Better Auth's internal logger (`Failed to create user ...`)                                                                                 | the submitted name and e-mail                           | `logger.log` replaced by `reportAuthLog` (`src/lib/auth-error.ts`)                    |
| Better Auth's router (`console.error("# SERVER_ERROR:", error)` for any error that is not an `APIError`; its `onError` hook cannot stop it) | the failing query with the password hash as a parameter | the adapter is wrapped with `guardFactory`, so the router only sees a sanitized error |
| Better Auth's `onAPIError` handler (default prints the error object)                                                                        | the same                                                | `onAPIError.onError` replaced by `reportAuthError`                                    |
| Session lookup (the token is a query parameter)                                                                                             | the session token                                       | Better Auth reports only "Failed to get session"; `getSessionUser` also sanitizes     |

- `src/lib/db-error.ts` is the boundary. A database failure becomes a `DatabaseError` whose only data is a validated SQLSTATE or driver code and a constraint name; the message, SQL, parameters, `detail` and `cause` chain are dropped. Callers that classify on the code (a foreign key violation `23503` becomes "not found") read `error.code`. Other errors pass through unchanged.
- The worker's `HandlerFailure` message is `Analysis handler failed (db_23514).`; non-database errors are reduced to their class name (`unexpected_TypeError`). Throwing still makes the queue retry exactly as before; only the stored content changed. The cost is diagnosis: the stored record and the log carry a code, not the original message or stack.
- **A new repository must be created with `guardRepository`.** `src/test/repository-guard.test.ts` enforces it: the files that touch the database must be exactly the listed repositories and composition roots (a new one fails the test until it is reviewed and listed), no other file may run queries, and every method of every listed repository is called against a database that fails like a real one and must reject with a `DatabaseError` and nothing printable from the failing query. Removing the guard from a repository, or adding an unreviewed file that queries the database, fails the test (both were tried).
- Tests (marker strings, no real data; each has a control showing the unguarded error does contain the marker): `src/lib/db-error.test.ts`, `src/lib/auth-error.test.ts`, `src/lib/authz.test.ts`, `src/worker/analysis-worker.test.ts`, `src/test/repository-guard.test.ts`, and against the `*_test` database `src/test/db-error.integration.test.ts`, `src/lib/auth-db-error.integration.test.ts` (sign-up user insert, sign-up account insert with the password hash, session lookup) and the pg-boss tests in `src/worker/analysis-worker.integration.test.ts`. The account-insert test creates a trigger in the test database for its duration and drops it afterwards. The same file also checks that sign-up, duplicate sign-up (422 `USER_ALREADY_EXISTS`), a wrong password (401), sign-in, session lookup and sign-out behave normally through the guarded adapter and log no database event.
- **Production output, checked once by hand, not by an automated test.** A production build (`next start`) was run against the `*_test` database with a validly signed session cookie whose token PostgreSQL rejects, and a sign-up whose name PostgreSQL rejects. The captured server output and both response bodies contained none of the markers, no SQL text, no `params:` dump, no password hash and no `PostgresError`; what Next.js printed was `APIError: Failed to get session` with a digest. This covers those two paths on 2026-10-17 with Next.js 16.4.0 and Better Auth 1.7.7. **Not exercised in a production build: a Server Action or page whose own repository call fails.** That path is covered by the integration tests (the repository rejects with a sanitized error) and by the fact that Next.js prints what it is given, but its actual output was not captured. A Better Auth upgrade can add new logging paths, so re-run the control tests above after one. Known cost: Better Auth's own log lines (for example its start-up warnings about the secret) now appear as `auth.log` with a code and no text, because its messages cannot be told apart from ones that interpolate data.

### Ownership checks

- Reading, listing, requesting, retrying and deleting analyses all go through repository functions filtered by `user_id`; there is no lookup by analysis id alone from user-facing code.
- The database enforces that an analysis and its job have the same owner (composite foreign key).
- The worker runs without a session. It authorizes by re-reading `(analysisId, userId)` and by reading the job as that user through the `job-intake` public API. A payload naming another user's id cannot read their data because the row and the job must both match.
- Missing, malformed and foreign ids return the same "not found" result, as for jobs.
- Cross-user access tests are required for every new read and write path.

### Provider failures

- A timeout, outage, missing model or unusable response ends the analysis as `failed` with a code. The UI shows a plain message and offers Retry where retrying can help.
- **No silent fallback.** If the configured provider fails, the system never substitutes the `demo` provider or a partial result.
- Output from the `demo` provider is labelled "Demo extraction (no AI model)". `demo` is allowed only when `NODE_ENV` is explicitly `development` or `test` (unset, `production` and any other value are refused), with no override.
- Failures do not expose stack traces, SQL, endpoints or provider messages to the browser.
- A stopped worker leaves analyses `pending`; the UI says an analysis is waiting rather than pretending to progress.

### What the score is not

The match score measures how much of the requirements **stated in a job description** the user's own profile covers, using fixed, versioned rules, and it reports how much information it could use (coverage). It is not a prediction of hiring, interview or offer probability, and the product must not present it as one. Missing information on either side is shown as missing, not scored as a gap.

### Job drafts (CV tailoring and cover letters): the narrow privacy exception

Approved for this feature only (decision recorded 2026-10-18). Candidate profile data may be sent to an Ollama instance that is **verified local**, solely to write the draft the user asked for. Nothing else changes: requirements extraction still sees only the job text, and the match path (`job-matching`) stays local, deterministic and computed on read.

**What the model receives (strict allowlist, built in one place, `src/features/job-drafts/domain/model-input.ts`):**

- Job: title, company, and the grounded requirements (skill names, minimum years, languages, work mode). Not the description, the link, the location or the notes.
- Profile: headline, summary, total years of experience, languages, and the skills with their level, years and evidence text. Up to 5 roles (kind, title, organisation, months, the candidate's description, the names of the skills they linked) and up to 5 projects (name, months, the candidate's own `contribution`, linked skill names). Not the name, e-mail, account or user ids, location, work modes, education, a project's description (what the project is) or its link. The project description is left out on purpose: it is not proof of what the candidate did (ADR 0008 phase 1b).
- Cover letters are signed `[Your name]` by code; the model is never given a name. The greeting and closing are added by code as well.

**Locality is enforced, not assumed (`src/lib/ai/local-endpoint.ts`, `local-fetch.ts`):**

1. The configured `OLLAMA_URL` must be `http:`, carry no credentials, and name `localhost` or a loopback IP literal (`127.0.0.0/8`, `::1`, IPv4-mapped loopback). The URL is parsed first, so decimal, octal and hexadecimal spellings are normalized before the check, and `localhost.example.com`, `127.0.0.1.example.com`, `user@host` tricks, `0.0.0.0`, private LAN addresses and `host.docker.internal` are refused.
2. At connection time the request goes through `node:http` with its own DNS lookup that accepts only loopback answers, so a name that resolves elsewhere (DNS rebinding included) cannot be used. No proxy is used and a redirect is never followed.
3. After the connection is made and **before a single byte of the request is written**, the peer address of the socket must be loopback. Otherwise the connection is destroyed.
4. Any failure is final: the draft ends `local_only_required`. There is no fallback to the demo provider, another endpoint or a hosted model. `LLM_PROVIDER` is ignored for drafts, and a missing `LLM_MODEL` also refuses.

**Limits of that guarantee (stated, not hidden):** "local" means the TCP peer is a loopback address. A service listening on loopback that forwards to another machine (an SSH tunnel, a port forward, a reverse proxy, a container port mapping to a remote host) cannot be detected from inside the application, and neither can an operating system whose `localhost` entry was altered. Deployments must not point loopback at a remote model. A genuinely local Ollama reached through a private address or `host.docker.internal` is refused rather than trusted.

**Other guarantees:**

- Generation starts only when the user presses the button, after the privacy notice on the Drafts card. Nothing is generated in the background or on page load.
- The queue payload is `{ draftId, userId }`. The worker reloads the job, the requirements and the profile from the database and checks ownership; the web request never hands profile data to the queue.
- Prompts, generated text, evidence and provider error bodies are never logged. Failures are reported as fixed codes; database errors go through the existing sanitizing boundary.
- Drafts are owner-scoped rows (composite foreign key to the job, deleted with the job or the user), shown only on the owner's job page. They are not used by analytics or by any other AI task.

**Output checks (`domain/grounding.ts`) and what they do not prove.** Valid JSON is not accepted as true. Every generated item must cite fact ids that exist, and is dropped unless all of these hold:

- **Skills:** it names only skills the candidate listed (or that the cited text itself names). A requirement of the job that the candidate lacks is never claimed.
- **Claims:** if it uses a word from a claim family (leadership, management, mentoring, ownership or responsibility, founding, staffing and team building, delivering and launching, awards and recognition, improvements and growth, degrees, certifications and licences, schools, publications and talks, seniority and titles, quality assertions such as "proven" or "instrumental", and the praise and outcomes a real model added to plain facts ("robust", "scalable", "efficient", "comprehensive", "seamless", "timely", "strong background", "success", "key to", "enhanced", "optimized"), durations such as "a decade" or "months", percentages), a cited fact, which the candidate wrote, must assert the same family **and contain what the claim is about**: the next few content words in the claim's clause. "Led code reviews" supports "led code reviews" but not "led the engineering organisation". A claim word in a cited fact that sits under a denial or a wish in the same clause ("no leadership experience yet", "haven't led a team", "want to lead a team", "aspiring team lead", "hoping to mentor") asserts nothing and supports nothing. Organisational phrasings such as "ran the engineering team", "in charge of", "tasked with", "hired", "grew the team" are claims; "ran tests" and "built REST APIs" are not.
- **Years and numbers:** each "N years" must be stated by a cited fact in a place that supports it: the `years` fact supports total experience; a skill's own years support only a claim that names that skill in the same clause ("5 years with TypeScript", not "5 years of professional experience"); the candidate's own sentences support what they say. Vague lengths ("several years", "many years", "for years", "years of experience" without a number, "a decade") are claims too and need a comparably vague statement in a cited fact; a numbered duration does not license a vague or larger one. Any other number, in digits or spelled out ("five", "millions"), must appear in a cited fact.
- **Wording:** in each sentence, most content words must come from the facts the item cites (at least half in a summary or letter paragraph, 60% in a bullet). It is checked per sentence so that one invented sentence cannot pass on the strength of grounded ones around it. Words that only the job supplies (requirement names, its phrasing, the years it asks for) do not count: the job description says what the employer wants, not what the candidate has. The job's title and company may be written out exactly, to name the role, and nothing more.
- **Form:** no placeholders in brackets, links or e-mail addresses; bullets must cite the candidate's own evidence.
- **Citations:** a cited id that does not exist is ignored, so each sentence must be supported by the real facts the item cites, and only real ids are stored; an item citing no real fact is rejected as `unknown_cite`.
- **Roles and projects:** a skill named next to cited work must be tied to it by the candidate's facts; employment words next to a cited role must come from a cited fact; and a sentence that names a role or project without citing that entry's own evidence may only restate the entry, so a project's `contribution` or a role's description is the only source of personal work.
- **Repeats:** a bullet that repeats another bullet or the summary (one's words contain the other's, or 80% are shared) is dropped.

Every rule runs sentence by sentence against the item's cited facts: a sentence that fails is removed, and an item with no sentence left is removed; each removal is counted ("1 sentence was removed because your profile did not support it"). When the removals leave nothing storable, a letter of fewer than two paragraphs or with nothing about the candidate's skills, or a CV without bullets although there is evidence, the worker makes **one** correction call ([ADR 0007](decisions/0007-one-correction-call-for-drafts.md)): the same allowlisted user message and rules, plus fixed guidance strings chosen by the rejection codes. The rejected model text is never sent back, and the correction's answer passes the same checks; only items that passed are combined. If no summary the model wrote passes in either answer, the CV uses the candidate's own `summary` fact (else their `headline`) word for word, checked by the same rules, and its prompt version is marked `+own-summary`; only a profile with neither fails the CV. A letter whose kept text names none of the candidate's skills gets one paragraph written by code from the candidate's own evidence (word for word; never from skill names alone, and a skill named only in the job's title does not count as the candidate's), checked by the same rules and marked `+own-paragraph`; like all candidate text it is the candidate's own words, so an instruction a candidate wrote into their evidence is repeated, not followed. A letter with nothing left fails as `unsupported_content` (not retried automatically); malformed output is `invalid_output`. Nothing unchecked is stored.

**What this cannot do:** prove that a sentence is true. The checks work on words, not meaning, and these are known and open: (1) the claim families are a fixed English word list, so a claim in words outside it ("ran the show", "set the technical direction", "made the system faster") is checked only by the word-overlap rule; (2) an invented employer, school or certificate is rejected as `unsupported_name` only when it is written with a capital letter inside a sentence and is neither in a cited fact nor a skill name ("Worked at Stripe on payments" is rejected); a name written in lower case, or a capitalised word that the candidate's own evidence also uses, is not caught; (3) the object rule reads a short window of words after the claim word and does not parse grammar, so a second claim in the same clause is checked only as far as that window reaches, and a paraphrased but true object can be rejected (the rules favour dropping a sentence over keeping a doubtful one); (4) negation and wishes are recognised by a fixed list of markers and per clause, so unusual wording ("leadership: none") is not; (5) the candidate's own evidence can be cited for a sentence it does not actually support, if the claim word and its object appear in it; (6) the overlap thresholds are untuned policy; they have been measured against a real local model (`qwen2.5:7b-instruct`) on synthetic profiles only (`docs/ai-eval.md`), where reading the rejected sentences showed them removing real embellishment, so they were kept rather than loosened; (7) a skill level is checked only when a level word ("beginner", "intermediate", "advanced", "expert", "basic") is followed by the skill or a list of skill names, so "Kubernetes at an advanced level" or "proficient in Kubernetes" is not; (8) the free-text skill scan reads ordinary-word skill names (`REST`, `Swift`, `Node`) only as written, so a lower-case `node` or `swift` meant as the skill is not checked by the skill rule. Drafts are labelled AI-assisted and must be reviewed before use.

### Match path: candidate data stays local

`src/features/job-matching/` reads the signed-in user's profile and skills only after the job's ownership and a completed analysis are confirmed, and compares them in-process with `scoreMatch`. The explanation and the suggestions are written by code from that result, and each suggestion's estimate re-runs `scoreMatch` on an in-memory copy of the profile. The stored profile is never written, and the suggestions only link to `/profile`. It has no access to the AI gateway, the extraction use case or the queue (its composition binds a queue that throws), and nothing is stored. Tests: a byte-identical model request (URL, method, headers, body) for the same job text with no profile, with a full profile and for another user, with unique profile markers absent from every request; import-boundary tests for the match path, the worker, the queue and the AI layer; an integration test that another user's skills never change a result and that foreign, missing and malformed ids are one `not_found`.

### Phase 2A: implemented controls and their limits

Implemented and unit-tested (`src/lib/ai/`, `src/features/job-analysis/`, `src/lib/log.ts`, `src/lib/env-schema.ts`):

- **One boundary.** Model calls go through the gateway only. The provider returns parsed JSON; the gateway validates it with the strict Zod schema (unknown keys, wrong types, out-of-range values and oversized arrays are `invalid_output`). There is no retry, repair or fallback.
- **Sanitized errors.** Only the five codes leave the gateway. Provider response bodies, status text and exception messages are never returned or logged.
- **Grounding.** A skill needs a quote that appears in the job text and that names the skill (a quote about something else does not count); years, languages, locations and work mode are checked against the text too. Ungrounded claims are removed and counted.
- **Prompt boundary.** The job text sits between lines derived from a hash of the text, so the text cannot close the boundary and add instructions. The prompt states that the text is data. This is a quality measure, not a control.
- **No model capabilities.** The provider call sends messages and a JSON Schema and receives text. No tools, URLs, code or SQL are offered or executed; redirects are refused.
- **Data minimization.** `extractRequirements(gateway, jobText)` takes the job text only. A test asserts that no profile or skill data reaches the provider, and an import-boundary test asserts that the AI layer and `job-analysis` import no candidate-profile, identity, database or queue code.
- **Log redaction.** The logger writes allowlisted fields only (event, code, duration, provider, model, prompt version, opaque ids, counters) and drops everything else, including any exception. The gateway logs event, code, provider, model and duration.
- **Configuration.** `LLM_PROVIDER=demo` is accepted only when `NODE_ENV` is explicitly `development` or `test`; an unset `NODE_ENV` is refused too, because the worker (`tsx`) does not set it. The worker checks this first (`src/worker/preflight.ts`) and exits with `worker.invalid_configuration` before it touches the database or queue. `ollama` requires `LLM_MODEL`.

Limitations, stated plainly:

- **Injection is not solved.** Grounding cannot tell a real requirement from one a hostile posting plants. The effect is bounded: the output can only change the analysis of that same posting for the user who saved it, and it is schema-limited text. It cannot reach another user's data, because no data access exists in this phase.
- **Little real-model injection testing.** The automated injection fixtures run through a fake provider and the demo extractor, which follows no instructions. Small manual runs with `llama3.2` and `qwen2.5:7b-instruct` are in `docs/ai-eval.md`; they are not a measurement of resistance.
- **Built and tested since Phase 2A:** owner-scoped persistence, the per-user quota and one-active-run rule, the worker's re-reading of ownership, and the failed and unavailable UI states (see "Verification status").
- **Ollama is trusted configuration.** The provider reads a response body fully before applying its 64 000-character cap, which is acceptable for a local trusted service but not for an untrusted endpoint. `OLLAMA_URL` must never come from user input.
- **Truncation is guarded, not eliminated.** Prompt and answer share an 8 192-token context. The gateway refuses input whose estimated size exceeds the budget (`too_long`, no request sent), and the Ollama provider rejects answers that stopped at a length limit, have no stop reason, or leave the window 95% full. The estimator is approximate (fitted to a proxy tokenizer, not the chat model), and token counts cannot prove the whole input was read, so some truncation could still go unnoticed. Details and limits: `docs/ai-architecture.md` ("Long inputs"). Not verified against a real model.

### Still to verify before production

Not done yet, and required before a public deployment: injection tested systematically against a real model (automated fixtures run only against fakes and the demo extractor; manual runs are small), a log sample from a real deployment reviewed for redaction, and the worker's database role privileges on the `pgboss` schema checked on a real deployment (`docs/decisions/0001-pg-boss.md`). Schema and grounding tests, cross-user tests and rate-limit tests exist (see "Verification status").

## Deployment requirements

- Serve over HTTPS and set `BETTER_AUTH_URL` to the public `https://` origin. Add other approved origins only through `BETTER_AUTH_TRUSTED_ORIGINS`.
- Set a unique `BETTER_AUTH_SECRET` of at least 32 characters. The placeholder in `.env.example` is for local use only.
- Set `AUTH_TRUSTED_PROXIES` for the deployment (see "Rate limits"), keep the application reachable only through those proxies, and apply migration `0010` first.
- Never log credentials, session tokens, CV contents or PII.
- `docs/deployment.md` has the container setup, health check, backup and rollback procedure, and what was and was not verified.
- Run the queue worker (`pnpm worker`) as a separate, supervised process with the same environment validation, keep Ollama reachable only from the application hosts, and review the log output for redaction (see "AI features").

## Verification status

**Job drafts:** tested as described in `docs/testing.md` (unit, PostgreSQL, a real pg-boss queue, Playwright with a stand-in local Ollama). A real Ollama model is exercised only in manual evaluations on synthetic data (`docs/ai-eval.md`), never in automated tests; the overlap thresholds in `grounding.ts` are measured on those runs only. **Not tested:** real candidate data, a loopback listener that forwards to another machine (cannot be detected), a modified `localhost` entry in the operating system, and `OLLAMA_URL` values other than loopback addresses. DNS answers and a non-loopback peer are simulated with a stub resolver and a fake socket.

Tested: origin validation and the rate-limit rules through the real Better Auth handler with in-memory counters (`src/lib/auth-config.test.ts`), the database-backed counters, concurrency, several instances and forwarding headers against PostgreSQL (`src/lib/auth-rate-limit.integration.test.ts`), proxy list validation (`src/lib/trusted-proxies.test.ts`), redirect rules (`src/lib/safe-redirect.test.ts`), proxy behavior (`src/proxy.test.ts`), and a manual smoke test against `next start` over plain HTTP on localhost.

Tested (unit, no model or database): the AI gateway, Ollama provider with mocked `fetch`, demo provider and factory, environment rules, logger redaction, requirements schema, prompt construction, grounding, extraction with injection fixtures, and the import boundaries (see "Phase 2A" above). Not tested against a real model.

Tested (database and queue, `*_test` database only, fake model): owner-scoped analysis persistence, the per-user quota and one-active-run rule under concurrent requests, conditional state transitions, the worker's ownership checks (a forged payload user id reaches nothing), idempotent processing under duplicate and simultaneous deliveries, retries and fail-closed behaviour when the model is unavailable or returns unusable output, and stale-run recovery, including with real pg-boss. The worker's use case has no access to candidate data and the model port receives only the job description (unit and import-boundary tests).

The request entry point (`requestAnalysisAction`) and the requirements UI are implemented and tested (unit tests for the action, `e2e/analysis.spec.ts`); scoring against the profile (`match-v1`, computed on read) is implemented and tested the same way (`e2e/match.spec.ts`, `job-matching` unit and integration tests). Not tested: a real model, a worker killed mid-attempt, and more than one worker process.

Not tested: HTTPS and `__Secure-` cookie behavior in a real deployment, a real proxy or load balancer (two instances share a database in the tests, but are not behind one), and the sign-in page's final navigation in a browser.
