# ADR 0006: Storage behind a provider port (local, S3-compatible, Cloudinary)

- **Status:** Accepted 2026-12-03 in a narrower form by ADR 0017: adapters `local` (development and
  tests) and `s3` (production); no Cloudinary adapter and no signed download URL. The text below is the
  original proposal, kept for history; ADR 0017 is what is built.
- **Related:** CV upload in `docs/progress.md` ("Next").

## Context

CV upload is not built. When it is, files are sensitive, must stay private, and the host is undecided.

## Decision (proposed)

Define a small port and keep SDKs inside adapters:

```ts
interface StorageProvider {
  put(input: { key: string; body: Buffer; contentType: string }): Promise<{ key: string }>;
  getSignedUrl(key: string, expiresInSeconds: number): Promise<string>;
  delete(key: string): Promise<void>;
}
```

Adapters: `local` (development and tests, served only through an authorised route), `s3` (AWS or any
S3-compatible service; the proposed default for CVs), `cloudinary` (media-oriented; check delivery settings
for PDF and raw files before use). Selected by a validated `STORAGE_PROVIDER` setting.

## Consequences (if adopted)

- Store provider and opaque object key in the database, never a public URL; keys do not trust filenames
  (proposed `users/{userId}/documents/{documentId}/{filename}`).
- Private buckets, short-lived signed URLs issued after an ownership check, content (magic-byte)
  validation, and a size cap (proposed PDF and DOCX, 5 MB).
- Deleting a document must survive partial failure (retryable cleanup), as the row and the object are not
  one transaction. Extracted text is untrusted input to the AI gateway.
- Needs approval before any code: the S3-versus-Cloudinary default and the cap are open questions.
