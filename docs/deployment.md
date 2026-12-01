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
4. Gemini, the primary provider (ADR 0015): set `GEMINI_API_KEY` and `GEMINI_MODEL` in
   `.env.production` (runtime secrets, never in the image). With `LLM_PROVIDER=gemini` (the default) the
   web and worker containers refuse to start without them. The worker needs outbound HTTPS to
   `generativelanguage.googleapis.com`. For no external processing, set `LLM_PROVIDER=ollama` instead.
5. Start: `... up -d --profile ollama`. The sidecar is needed for drafts, which never use Gemini. Then
   run `... exec ollama ollama pull <LLM_MODEL>`, and `<LLM_DRAFT_MODEL>` if set. Without it, drafts are
   refused and the rest of the app works.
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

## Security notes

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
