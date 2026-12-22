# ADR 0017: CV upload, private storage, malware scanning and local extraction

- **Status:** Accepted 2026-12-03 by the owner (expanded P0). Implemented the same day. Accepts and
  narrows ADR 0006 (storage port). Extends ADR 0004: a second module, `cv-import`, may send candidate
  data to a model, and only to the verified-local Ollama.
- **Related:** ADR 0004, 0005, 0006, 0012, `src/features/cv-import/`, `src/lib/storage/`,
  `src/lib/malware-scan.ts`, `src/app/(app)/profile/import/`, `src/app/api/cv-documents/`,
  `docs/security.md` ("CV import").

## Context

A CV is the most sensitive document JobPilot holds: contact details, employment history, sometimes
more. The owner wants upload and extraction in P0, with Gemini extraction disabled pending a privacy
review, extraction on the local Ollama, ClamAV scanning, local storage in development and private
S3-compatible storage in production, and deletion 30 days after review.

## Decision

### Files

1. PDF and DOCX only, at most 5 MB as a safety bound. The upload is refused unless the extension, the declared type and
   the file's own signature agree (`%PDF-` for PDF; a ZIP local header for DOCX).
2. There is no product-level stored-CV or daily-upload quota for now. Retention still removes files,
   extracted text and suggestions after the configured period.
3. The upload is a route handler, `POST /api/cv-documents` (`withUser`), not a Server Action, so the size
   limit is enforced on this route only: `Content-Length` is checked first and the body is read with a
   hard cap. The user must tick an unticked consent box; the time of consent is stored.

### Storage (ADR 0006, accepted here in a narrower form)

4. A port with three operations, `put`, `get` (size-capped) and `delete`. No signed download URL: the
   original file is never served back to anyone.
5. Adapters: `local` (a directory, development and test only; refused when `NODE_ENV=production`),
   `s3` (any S3-compatible service; private bucket; requests signed with AWS Signature V4 in code, no
   SDK dependency; path-style; HTTPS required in production), and Cloudinary authenticated raw assets
   for private production storage. Cloudinary credentials must be valid and belong to the same account.
6. Object keys are generated: `cv/{userId}/{documentId}`. The file name the user gave is kept only as
   display text (control characters stripped, 200 characters), never as a path.

### Scanning and parsing (worker only)

7. The web request stores the file and enqueues `{ documentId, userId }` (ADR 0005). The worker scans the
   file with ClamAV (`clamd` `INSTREAM` over TCP) before any parser touches it. An infected file is
   deleted at once and the document becomes `rejected` (`malware_detected`). A scanner that cannot be
   reached is retried, then the run fails closed (`scan_unavailable`). `CV_SCANNER=none` exists for
   development and tests and is refused when `NODE_ENV=production`.
8. Parsing has hard limits: PDF at most 10 pages, extracted text at most 20 000 characters, in a
   `worker_threads` thread with a 128 MB heap and a 20 s wall clock (terminated on overrun), with
   pdf.js `isEvalSupported: false`. DOCX is read by a small bounded ZIP reader (at most 200 entries,
   `word/document.xml` at most 5 MB inflated, inflation capped with `maxOutputLength`) and its XML is
   reduced to text without an XML parser that could resolve entities. Encrypted PDFs fail as
   `password_protected`.
9. New dependency: `pdfjs-dist` (Mozilla's PDF.js), the only way to read PDF text without writing a PDF
   parser. DOCX, S3 signing and the ClamAV protocol need no dependency.

### Extraction

10. The model is the verified-local Ollama through the same local-only gateway as drafts
    (`createLocalOllamaGateway`; `LLM_DRAFT_MODEL` or `LLM_MODEL`). There is no switch to Gemini: a
    Gemini path needs its own ADR, the owner's privacy review and approval (as ADR 0012 for drafts).
11. The prompt is versioned (`cv-extract.v1`), the answer is validated by a strict Zod schema, and then
    **grounded in code**: a suggested skill, role title, organisation, institution or project name is
    kept only when it appears in the CV text; a summary only when it is a sentence of the CV. Dates are
    kept only when their year appears. Contact details (name, e-mail, phone, address) are not asked
    for and not stored.
12. Suggestions are stored in `cv_document.proposal` (versioned JSON), apart from the profile. Nothing
    reaches the profile until the user reviews it.

### Review

13. The review page lists each suggestion next to the current profile, unticked, with editable fields.
    Only ticked items are applied, each through the existing `candidate-profile` use cases and their
    validation (`addMySkill`, `addMyExperience`, `addMyEducation`, `addMyProject`, `updateMyProfile`).
    The user can also dismiss everything. The review is claimed (a conditional UPDATE) before the
    first profile write, so a double submit or a resend cannot add the same entries twice; if nothing
    could be added, the claim is released so the user can correct the values. `cv.applied` is audited
    only when something was added.

### Retention and deletion

14. Statuses: `pending`, `scanning`, `extracting`, `ready`, `rejected`, `failed`. A rejected or failed
    document's file and text are deleted when it reaches that state.
15. `purge_after` is set to 30 days after the CV became ready, and reset to 30 days after review. The
    worker's recovery sweep deletes the file, the extracted text and the suggestions (rejected and
    applied alike) when it passes, and records `cv.purged`. What the user applied stays in the profile.
16. "Delete" removes the stored file first, then the row (text and suggestions with it), so a failure
    leaves something the user can delete again and never an orphaned file.

### Audit

17. `audit_event` rows: `cv.uploaded` (with consent), `cv.ready`, `cv.rejected`, `cv.applied`,
    `cv.dismissed`, `cv.deleted`, `cv.purged`. Ids and counts only.

## Consequences

- CV import needs `pnpm worker`, a local Ollama with a model, and in production ClamAV plus a private S3
  or Cloudinary storage configuration.
- Extraction quality on real CVs is unmeasured. Grounding means a model can omit but not invent; what
  it omits the user types in.
- Deleting a user (cascade) removes the rows but not the stored files; there is no account deletion
  flow in P0, so this is recorded as a known issue for when one is built.
- Certifications and achievements are not extracted: the profile has no fields for them yet.
