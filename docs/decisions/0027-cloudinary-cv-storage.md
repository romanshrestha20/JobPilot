# ADR 0027: Cloudinary for private CV storage

- **Status:** Accepted for implementation 2026-12-17 by the owner request.
- **Related:** ADR 0017, ADR 0006, `src/lib/storage/`.

## Decision

JobPilot supports Cloudinary as a CV storage backend. The provider uploads CV files as `raw` assets
with delivery type `authenticated`, using server-side signatures. It never uses unsigned uploads,
public delivery URLs, browser-side credentials or Cloudinary transformations.

The existing `StorageProvider` contract remains unchanged: `put`, `get` and idempotent `delete`.
Cloudinary is selected with `STORAGE_PROVIDER=cloudinary` and requires the server-only
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` settings. S3 and local
development storage remain supported.

Cloudinary does not change the CV privacy boundary. ClamAV scanning still happens before parsing,
extraction still runs through the verified-local Ollama gateway, and review/retention/deletion rules
remain unchanged. The database stores the normal generated storage key; Cloudinary's public ID is an
internal derived value without a synthetic extension, and is never exposed to the browser.

## Consequences

- No database migration or new runtime dependency is needed.
- Production deployments need outbound HTTPS to Cloudinary and must configure an authenticated raw
  asset policy in the Cloudinary product environment.
- The real Cloudinary account, retention, region and deletion behavior still require deployment
  verification before public release.
