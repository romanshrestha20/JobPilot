# ADR 0004: Candidate data goes only to a verified-local Ollama

- **Status:** Accepted. Decision recorded 2026-10-18 in `docs/ai-architecture.md` (section 13, item 4).
  Still in force for candidate data after ADR 0015 (2026-12-01) made Gemini the primary provider for
  job extraction.
- **Related:** `docs/security.md` ("Job drafts"), `src/lib/ai/local-endpoint.ts`, `local-fetch.ts`,
  `local-gateway.ts`, `src/features/job-drafts/domain/model-input.ts`.

## Context

CVs and profiles are private personal data. Requirements extraction needs only the job text, and matching
is deterministic. CV tailoring and cover letters are the one feature that needs profile text in a prompt.

## Decision

Only `job-drafts` may send candidate profile fields to a model, only the allowlisted fields in
`model-input.ts`, and only through `createLocalOllamaGateway`, which refuses unless the endpoint is
verified local. There is no cloud fallback, no demo fallback and no other endpoint; any failure ends the
run as `local_only_required`. `LLM_PROVIDER` is ignored for drafts.

## Consequences

- "Local" is enforced, not assumed: URL must be plain `http` on `localhost` or a loopback IP, DNS answers
  must be loopback, and the connected socket's peer must be loopback before any byte is written
  (`local-fetch.ts`).
- Limit, stated in `docs/security.md`: a loopback listener that forwards to another machine (tunnel, port
  forward) cannot be detected.
- Drafts do not work without a local model, and the demo provider has no draft handler.
- Extraction still goes through the configured provider but sees job text only; `job-matching` cannot reach
  the gateway at all (`src/features/job-matching/boundary.test.ts`).
- Draft evaluation sends synthetic data only (`pnpm ai:eval:drafts`).
