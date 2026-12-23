# Deployment

One image (`Dockerfile`) runs three roles, chosen by the command: **web** (default), **worker**, and
**migrate** (a one-shot). `docker-compose.prod.yml` wires them with PostgreSQL 17 + pgvector. It is a
single-host setup behind your own TLS reverse proxy. Nothing here deploys anywhere by itself.

Rules that apply: `AGENTS.md` (hard rules, privacy rules), `docs/security.md` ("Deployment requirements").

## What was verified

Verified locally on 2026-10-30 (Docker 29.1.3, macOS, HTTP on localhost, throwaway secrets, torn down after):
image builds; `config -q` is valid; migrations apply through the `migrate` service; web turns healthy and
`/api/health` returns 200; an unauthenticated page redirects to sign-in; PostgreSQL has no published
port; web and worker run as the non-root `node` user; stopping the database turns the probe into 503 and
it returns to 200 after the database restarts; the database container can be recreated and the data
(a probe table and 13 migration rows) is still there; a `pg_dump` restores into a scratch database with
the same table and migration counts; the worker starts, logs `worker.started`, stops on SIGTERM in about 1 s
with exit 0 (`worker.stopped`), and starts again.

**Not verified:** HTTPS, a real reverse proxy and `AUTH_TRUSTED_PROXIES` behaviour; a Linux host; the
`ollama` sidecar profile (never pulled or started, so no job ran through the containerised worker); a
sign-in and a full workflow inside the containers; the worker resuming in place (without a restart) after a
database outage (it logged `queue_error` during one); a rollback; behaviour under load; web draining of
in-flight requests (see Shutdown). Treat this as validated configuration plus a smoke test, not a
verified production deployment.

## First deployment

1. Copy `.env.production.example` to `.env.production` (git-ignored) and fill in `POSTGRES_PASSWORD`
   (`openssl rand -hex 24`), `BETTER_AUTH_SECRET` (`openssl rand -base64 48`), `BETTER_AUTH_URL` (the
   public `https://` origin) and `AUTH_TRUSTED_PROXIES`. Keep the file `chmod 600`; it is never baked into
   the image (`.dockerignore` excludes it).
2. Build: `docker compose -f docker-compose.prod.yml --env-file .env.production build`. Set
   `JOBPILOT_TAG` first so the image has a name you can return to.
3. Migrate (explicit, never at start):
   `docker compose -f docker-compose.prod.yml --env-file .env.production --profile ops run --rm migrate`.
   Migrations only add; read the new SQL in `drizzle/` before running it on a database with data.
   Migration `0017` (ADR 0013) widens two `job_analysis` constraints and adds the nullable
   `requested_provider` column; it is needed before code from that release runs.
   Migration `0018` adds the `application_interview` table.
   Migration `0019` (ADRs 0016 to 0018) adds the `audit_event` and `cv_document` tables and two
   nullable `job_posting` columns (`import_source`, `imported_at`) with a CHECK; it only adds.
   Migrations `0030` and `0031` add onboarding turn lease/retry state and normalized owner-scoped
   uniqueness constraints; run the backup, restore rehearsal and duplicate preflight described below
   before applying them to a database with existing profile data.
4. Gemini, the primary provider (ADR 0015): set `GEMINI_API_KEY` and `GEMINI_MODEL` in
   `.env.production` (runtime secrets, never in the image). With `LLM_PROVIDER=gemini` (the default) the
   web and worker containers refuse to start without them. The worker needs outbound HTTPS to
   `generativelanguage.googleapis.com`. Groq is the explicit secondary route when its credentials and
   strict-structured-output model are configured.
5. Candidate-data routes remain `disabled` until privacy, consent and owner-approval gates are complete.
   If those gates are later approved, configure the task-specific Gemini or Groq provider variables;
   Ollama is only a local/test compatibility path and is not a production fallback. No Ollama sidecar
   is required by the target production architecture.
   5a. Optional sign-in providers (ADR 0016, 0019): set `GOOGLE_CLIENT_ID`/`_SECRET` and
   `LINKEDIN_CLIENT_ID`/`_SECRET` from the owner's OAuth clients, and register
   `${BETTER_AUTH_URL}/api/auth/callback/google` and `.../callback/linkedin` exactly. LinkedIn needs only
   the self-service "Sign In with LinkedIn using OpenID Connect" product.
   5b. CV import (ADR 0017), optional: use Cloudinary with a product environment configured for private
   authenticated raw assets and an API key permitted to create and delete raw resources, then set
   `STORAGE_PROVIDER=cloudinary`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and
   `CLOUDINARY_API_SECRET`. Keep all three values server-only. Start the
   scanner with `--profile clamav` (signatures download on first start) and keep `CV_SCANNER=clamav`,
   `CLAMAV_HOST=clamav`. The worker needs outbound HTTPS to Cloudinary and a local Ollama model (the
   `ollama` profile), as drafts do. Without storage the CV page says upload is not set up. S3 remains
   supported as an alternative backend.
   5c. Job import (ADR 0018), optional: after confirming the source's API terms, set
   `JOB_IMPORT_SOURCES=greenhouse,lever` (or one of them). The web container then needs outbound HTTPS
   to `boards-api.greenhouse.io`, `api.lever.co` and `api.eu.lever.co`, and to nothing else for this.
6. Check: `... ps` shows `web` healthy; `curl -i http://127.0.0.1:${WEB_PORT:-3000}/api/health` returns 200.
7. Point the reverse proxy at `127.0.0.1:${WEB_PORT}`. It must append to `X-Forwarded-For`, and the
   address it connects from must be listed in `AUTH_TRUSTED_PROXIES` (see `docs/security.md`).

## Health, logs, errors

- `GET /api/health` (unauthenticated, no caching): 200 `{"status":"ok"}` when the web process can run
  `select 1` within 2 s, else 503 `{"status":"unavailable"}`. The body carries no detail; the log line is
  `health.failed` with `code: db_unavailable`. It checks the database only, not the worker or Ollama.
- The worker has no HTTP port and no Compose healthcheck. Supervision is `restart: unless-stopped`; a
  startup configuration error exits 1 with `worker.invalid_configuration` (setting names, never values).
  Watch for the absence of `worker.started` after a restart and for repeated `queue.error`.
- Logs are one JSON object per line on stdout (`src/lib/log.ts`, an allowlist: no CV, profile, prompt,
  model output, token or PII). Read them with `docker compose ... logs -f web worker`. There is no external
  error reporter; adding one is a dependency decision and needs approval.

## Shutdown and recovery

- `init: true` forwards SIGTERM. The worker stops its queue and closes its pool (`stop_grace_period: 120s`,
  because a model call can run up to `LLM_TIMEOUT_MS`). A run cut off anyway is restarted by stale-run
  recovery when the worker next starts.
- `next start` exits at once on SIGTERM (exit 143 observed); in-flight HTTP requests are not drained.
  Long work is never held in a request (it is queued), so this loses at most one request per stop.
- Compose restarts both services after a crash. PostgreSQL data lives in the `pg_data` named volume and
  survives `down` and container recreation. `down -v` deletes it.

## Backup and restore

Back up before every migration and on a schedule (not automated here):

```
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  pg_dump -U jobpilot -d jobpilot -Fc > backup-$(date +%F).dump
```

It includes the `pgboss` schema. A dump holds candidate data: store it encrypted, off the host, with the
same care as the database, and delete old ones.

Restore into a scratch database first and compare, then (if restoring for real) stop `web` and `worker`:

```
... exec -T db psql -U jobpilot -d postgres -c 'create database restore_check;'
... exec -T db pg_restore -U jobpilot -d restore_check --no-owner < backup-YYYY-MM-DD.dump
... exec -T db psql -U jobpilot -d restore_check -c 'select count(*) from drizzle.__drizzle_migrations;'
```

To replace the live database: stop web and worker, `drop database jobpilot; create database jobpilot;`
(this is destructive: take a fresh dump first), `pg_restore -d jobpilot --no-owner`, start the services.
Restore was verified into a scratch database only, not over a live one.

## Release and rollback

1. Back up. 2. Build with a new `JOBPILOT_TAG`. 3. Run `migrate`. 4. `up -d` (recreates web and worker).
2. Check `/api/health`, sign in, run one analysis.

Rollback of the **application**: set `JOBPILOT_TAG` back to the previous tag and `up -d`. This works only if
the previous code runs on the current schema. Migrations here are forward-only; there is no down
migration, so a rollback past a schema change means restoring the pre-release backup (and losing data
written since). After `0017`, a rollback to code from before it also has to cope with rows whose
`provider` or `failure_code` is `gemini`, `rate_limited` or `provider_changed`; the old constraints cannot
be restored while such rows exist (ADR 0013). Prefer additive migrations and ship the code that stops using a column before the migration
that drops it.

### Release checklist for the expanded P0 (ADRs 0016 to 0020)

Nothing here has been done on a real server; each item is an owner step. Tick them in order.

- **Backups and migration.** Take and restore-check a dump; read `drizzle/0019_*.sql` (additive: two
  tables, two nullable columns, CHECKs); run `migrate`. Rollback after `0019`: older code ignores the new
  tables and columns, so the previous tag runs as is; the tables only go with a restore.
- **Secrets.** Google and LinkedIn client secrets, Cloudinary or S3 credentials and `BETTER_AUTH_SECRET` only in
  `.env.production`; none in the image, the repository or a log. Rotate any that were ever pasted
  elsewhere.
- **Identity.** Callback URLs registered exactly; one real sign-in, link and unlink with each provider;
  an existing password user signing in with a provider is refused with the connect-from-Account message.
- **CV import.** Cloudinary assets must be `raw/authenticated` (or the S3 bucket must be private); a
  public read of a known key fails. ClamAV must be running and healthy, and the EICAR test file is
  refused as `malware_detected`; one real PDF and DOCX must pass through a real local model and review;
  deletion must remove the object; `CV_SCANNER=none` and `STORAGE_PROVIDER=local` are refused by
  production env validation.
- **Job import.** The terms check recorded in `docs/security.md` before `JOB_IMPORT_SOURCES` lists a
  source; the egress allowlist limited to the three API hosts; an unsupported link answers "not
  supported yet".
- **Privacy.** `LLM_PROVIDER` only affects job extraction (ADR 0020); drafts and CV extraction reach
  only the `ollama` sidecar. The upload consent text matches the deployed retention (30 days).
- **Observability.** The log lines to watch are `cv.*`, `job.import*` and `auth.*` events (codes and
  ids only); `audit_event` holds links, unlinks, CV and import events. An external error reporter is
  still not set up (`docs/progress.md`).
- **Accessibility.** Keyboard and screen-reader pass of sign-in errors, `/account`, `/profile/import`
  (upload, progress, review, delete) and the job import field on a real device; the automated checks
  cover 375px layout and field names only.

## Security notes

## Cloud AI routing status

The target runtime is cloud-first: Gemini is primary and Groq is secondary behind the provider gateway.
`JOB_ANALYSIS_PROVIDER` and `JOB_ANALYSIS_MODEL` provide independent public-job routing, including Groq
after migration `0027`. Candidate
data routes (`CV_EXTRACTION_PROVIDER`, `CV_TAILORING_PROVIDER`, `COVER_LETTER_PROVIDER` and
`ONBOARDING_PROVIDER`) default to `disabled`; no cloud candidate-data processing is enabled. Ollama is
not required by the target architecture and remains only as an explicit local/test compatibility path.
See `docs/migrations/phase-b-provider-snapshots.sql`.

- PostgreSQL publishes no port; only `web` binds a port, to `127.0.0.1`. Put TLS in front of it.
- Containers drop all capabilities, set `no-new-privileges`, and run as the `node` user. The root
  filesystem is writable (Next.js writes its cache under `.next`).
- The `.env.production` file reaches the web and worker containers whole, including `POSTGRES_PASSWORD`.
  Docker secrets or an external secret store would narrow that; not done.
- The `ollama` sidecar joins the worker's network namespace so `http://localhost:11434` is the container's
  own loopback, which satisfies the "local only" rule for candidate data without a remote or LAN model. It
  publishes no port. The image tag is `latest`; pin it. On Linux you can instead run Ollama on the host and use
  `network_mode: host` for the worker; that is untested.
- The image includes dev dependencies (the worker runs TypeScript through `tsx`). Larger than a standalone
  build; chosen to keep one code path.
- No image scan or SBOM step exists.
