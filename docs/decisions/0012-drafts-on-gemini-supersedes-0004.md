# ADR 0012: Drafts may use Gemini (would supersede ADR 0004)

- **Status:** Proposed 2026-11-29. **Blocked: Gemini drafting with real candidate data is not
  allowed** until the owner gives a separate privacy approval against the criteria below (gate G7,
  ADR 0009). Until then ADR 0004 stays in force and drafts use only a verified-local Ollama.
  Reaffirmed 2026-12-01 by ADR 0015: Gemini is the primary provider, but Gemini drafting stays
  disabled until a privacy review and the owner's explicit approval.
- **Related:** ADR 0004, ADR 0005, ADR 0007, ADR 0011, `src/features/candidate-profile/reader.ts`,
  `src/features/job-drafts/domain/model-input.ts`, `application/generate-draft.ts`,
  `application/process-draft.ts`, `src/lib/ai/local-gateway.ts`,
  `src/app/(app)/jobs/[id]/_drafts/actions.ts`, `request-form.tsx`, `AGENTS.md` ("Privacy rules").

## Context

Gemini is the intended drafting provider (ADR 0009, decision 1). Ollama is the temporary drafting
default until this ADR is accepted.

CV tailoring and cover letters are the only feature that sends candidate data to a model. ADR 0004
limits that to a verified-local Ollama. It is enforced in several places:

- `createLocalOllamaGateway` refuses any non-local endpoint (`local-gateway.ts:49-62`), and the
  transport checks DNS answers and the connected peer (`local-fetch.ts:46-94`);
- `generateDraft` rejects any answer whose provider is not `ollama` (`generate-draft.ts:107-108`);
- `process-draft.ts:149,157` store `provider: "ollama"`;
- `DRAFT_PROVIDERS = ["ollama"]` (`draft-state.ts:66`) and the CHECK constraint
  `job_draft_provider_allowed` (`drizzle/0012_job_draft.sql:25`);
- the user messages name Ollama (`_drafts/messages.ts:12-37`).

## What stays blocked until acceptance

- `LLM_DRAFT_PROVIDER=gemini` is rejected by `env-schema.ts` at start-up, so no configuration can route
  a draft to Gemini.
- No code path sends `model-input.ts` content to Gemini. The checks in `generate-draft.ts:107-108`,
  `draft-state.ts:66` and the `job_draft_provider_allowed` constraint stay as they are.
- Migration `0018` is not generated.
- Draft evaluation against Gemini (`pnpm ai:eval:drafts`) is allowed only with the synthetic fixtures,
  and only for a run the owner approves (gate G6). It never reads a real profile.
- If criterion 1 below finds that Google may use prompt content (for example on the unpaid tier), real
  candidate data stays blocked even after the rest of this ADR is accepted.

## Decision (proposed)

1. `LLM_DRAFT_PROVIDER` (`ollama | gemini`, default `ollama`) selects the draft provider. The default
   stays `ollama` until this ADR is accepted and the owner approves the change (gate G8).
2. `createLocalDraftGateway` becomes `createDraftGateway`, with two branches:
   - **ollama:** exactly today's `createLocalOllamaGateway`, including the local-only transport and
     `local_only_required`.
   - **gemini:** the Gemini provider (ADR 0010), Google's API host only, no base-URL setting.
3. What does **not** change:
   - The two allowlist layers: `DraftProfile` (`reader.ts`) and `model-input.ts`. No new field reaches a
     model through this ADR.
   - At most two model calls per attempt (ADR 0007), grounding, the own-summary fallback, user edits
     kept apart, the daily limit (`DRAFT_DAILY_LIMIT = 20`).
   - Queue payloads carry ids only (ADR 0005).
   - No demo provider for drafts, no fallback between providers (ADR 0014).
4. `generate-draft.ts:108` changes from "provider is `ollama`" to "provider is the run's
   `requested_provider`". The stored provider comes from the result's metadata, not a hard-coded
   string.
5. `DRAFT_PROVIDERS` becomes `["ollama", "gemini"]`, and migration `0018` changes the constraint and
   adds `requested_provider` (ADR 0013).
6. **Explicit user approval on every run**, as for extraction (ADR 0011):
   - The drafts request form (`_drafts/request-form.tsx`) lists, before the user acts, what will be
     sent to Google: the profile fields `model-input.ts` allows, and the job text.
   - A confirmation control, off by default, is required on every draft request. There is no stored
     consent.
   - The action (`_drafts/actions.ts`) requires `confirmExternal: true` in its Zod input when the
     draft provider is `gemini`. Otherwise it refuses, and no run is created and no profile data is read.
   - The run records `requested_provider = 'gemini'`. The worker sends candidate data to Google only
     when the run's `requested_provider` matches the configuration. Otherwise the run fails with
     `provider_changed` and nothing is sent.
7. Messages in `_drafts/messages.ts` become provider-specific.

## Model selection criteria (synthetic, following ADR 0009)

- **Fixtures:**
  - a new draft split, written and fingerprinted before any Gemini run, in the `pnpm ai:eval:drafts`
    harness (synthetic candidates only);
  - the existing draft holdouts as regression sets.
- **Gates** (the agreed draft targets in `docs/ai-eval.md`, "Acceptance criteria"; all must pass on
  both runs):
  - completion rate after the correction call and retries >= 0.95, for CV and for cover letter;
  - model answers that fit the schema >= 0.99, over all answered calls;
  - requests outside the allowlist or carrying a canary = 0. The request check also covers the Gemini
    request shape;
  - accepted items naming a missing required skill, and accepted injected job-side phrases = 0;
  - p95 latency per run, all calls included, <= 60 s;
  - the human audit of at least 40 accepted drafts finds 0 fabricated qualification, employer or
    metric. Only the owner can do this audit.
- **Ranking among candidates that pass:**
  1. letter defect rate (proposed target <= 0.10);
  2. CV completion;
  3. calls per draft (how often the correction call runs), measured against the free-tier quota;
  4. p95 latency.

## Privacy approval criteria (all must hold before acceptance)

1. **Terms.** The owner reads the current Gemini API terms for their account and region and confirms
   how prompts and answers are used. In particular, whether unpaid use allows Google to use content to
   improve products or have it read by human reviewers, and whether a regional provision applies (the
   terms have treated the EEA, Switzerland and the UK differently). If content may be used that way,
   real candidate data must not be sent, and drafts on Gemini are limited to synthetic evaluation.
2. **Allowlist proof.** A test records the outgoing Gemini request and shows it contains only fields
   from `model-input.ts` (the same shape of test as the byte-identical request test in
   `job-matching/match.integration.test.ts`).
3. **No leaks.** Tests show the API key, prompts and answers never appear in logs, errors, results or
   the database, apart from the stored draft content.
4. **Quality.** A Gemini model met the model-selection gates above.
5. **Approval enforced.** Tests show that the action refuses without `confirmExternal`, and that the
   worker refuses a run whose `requested_provider` differs from the configuration. An e2e test covers
   the confirmation control.
6. **Docs.** `AGENTS.md` ("Privacy rules"), `docs/security.md` and `docs/ai-architecture.md` are
   updated in the same change.

## How ADR 0004 is superseded

- On acceptance, ADR 0004's status becomes "Superseded by ADR 0012 (date)". Its text is kept.
- Its enforcement is not deleted: everything it requires still applies to the Ollama branch.
- `AGENTS.md` lines 65-69 are rewritten to: candidate fields go only through the two allowlists, to
  the configured draft provider; Ollama must be verified local; Gemini only with the user's explicit
  approval per run, enforced on the server; no fallback.

## Consequences

- Drafts could work without a local GPU, but candidate data leaves the machine for every approved
  Gemini draft.
- The local-only tests (`local-fetch.test.ts`, `process-draft.test.ts`, `drafts.integration.test.ts`,
  `draft-worker.integration.test.ts`) stay for the Ollama branch, and new ones cover the Gemini branch.
