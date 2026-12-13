# ADR 0018: Job import from a pasted link, through approved source APIs only

- **Status:** Accepted 2026-12-03 by the owner (expanded P0: "Greenhouse and Lever API adapters only,
  subject to confirming their current terms permit this use"). Implemented the same day, **switched off
  by default** until the owner records that check (`JOB_IMPORT_SOURCES`).
- **Related:** `src/features/job-intake/import/`, `src/app/(app)/jobs/new/`, `AGENTS.md` ("Job sources:
  no scraping"), `docs/security.md` ("Job import").

## Context

Users paste job links. Until now the server never opened one (`docs/security.md`). Fetching an
arbitrary URL from the server is a server-side request forgery risk (internal services, cloud metadata,
DNS rebinding, redirects), and reading arbitrary job pages is scraping, which the project rules forbid.

Greenhouse and Lever publish read-only job APIs meant for building job sites, with no authentication
for published postings: the Greenhouse Job Board API (`boards-api.greenhouse.io/v1/boards/{board}/jobs/{id}`)
and the Lever Postings API (`api.lever.co/v0/postings/{site}/{id}`, EU: `api.eu.lever.co`). Their
current terms of service were **not** read in full when this was written.

## Decision

1. **The pasted link is never fetched.** It is parsed with `URL` and matched against a fixed list of
   patterns. A match yields only identifiers (board or site slug, job id) that pass strict patterns
   (`[a-z0-9-]` slugs, digits or a UUID). The request goes to a fixed `https://` API host built in
   code from those identifiers. Anything else gets "This job source is not supported yet" with the manual
   form, and no request is made.
2. **Sources.** `greenhouse` (`boards.greenhouse.io`, `job-boards.greenhouse.io`) and `lever`
   (`jobs.lever.co`, `jobs.eu.lever.co`). Each source is enabled only when listed in
   `JOB_IMPORT_SOURCES` (comma-separated, empty by default). The owner enables a source after
   confirming its terms permit this use; `docs/security.md` keeps the compliance record.
3. **Fetch hardening**, even though the hosts are fixed:
   - `https:` only, no credentials, method `GET`, no cookies, a fixed `User-Agent`;
   - redirects refused (`redirect: "error"`);
   - the host's DNS answers are checked before connecting, and any private, loopback, link-local,
     multicast, unique-local or reserved address is refused (`public-address.ts`);
   - 8 s timeout, 1 MB response cap (read as a stream), `application/json` only;
   - one request per import; no retry.
4. **Untrusted content.** The JSON is validated with Zod. HTML descriptions are reduced to plain text
   in code (tags dropped, entities decoded, never rendered as HTML), then cut to the existing field
   limits. Nothing in the response is executed or followed.
5. **Review first.** The import fills the normal "Add a job" form. Nothing is saved until the user
   submits it, and the usual validation and duplicate check apply.
6. **Provenance.** A saved job keeps `import_source` (`greenhouse` | `lever`) and `imported_at`. These
   come from a token signed with a key derived from `BETTER_AUTH_SECRET` (HMAC-SHA256 over user id,
   source, link and time, valid 1 hour), so a form cannot claim an import that did not happen. The job
   page shows "Imported from Greenhouse on …; check it against the original posting."
7. **Rate limit.** 30 imports per user per hour, counted from `audit_event` (`job.import_fetched`).
8. **No model.** The APIs return structured data, so no AI normalisation is used.

## Consequences

- Until the owner sets `JOB_IMPORT_SOURCES`, every link gets "not supported yet". That is intended.
- Postings on other sites (LinkedIn, Indeed, company pages) are not importable. Adding a source needs
  a public API whose terms allow it and an entry in the compliance record.
- An imported job is the user's own copy: a stale import is corrected by editing it. There is no
  central "report this import" channel, since there is no operator review in P0.
