# ADR 0011: Gemini for job-requirement extraction

- **Status:** Accepted 2026-11-29 by the owner ("complete all the implementation of the phases as approved plans"); implemented for extraction the same day, see "Implementation" below. The model-selection evaluation has not run.
- **Related:** `src/features/job-analysis/application/extract.ts`, `domain/grounding.ts`,
  `domain/posting-lines.ts`, `domain/prompt.ts`, `src/app/(app)/jobs/[id]/_analysis/actions.ts`,
  `request-form.tsx`, `analysis-panel.tsx`, `docs/ai-eval.md` ("Acceptance criteria", "Extraction
  holdout 2").

## Context

Extraction sends the job description and nothing else (`extract.ts:41-48`, ADR 0004 "Consequences").
The answer is validated against `jobRequirementsSchema` (`requirements.ts:53`) and then grounded in the
text by code (`groundRequirements`). The negation and fake-boundary safeguards are in code
(`posting-lines.ts`). On extraction holdout 2, `qwen2.5:7b-instruct` met the owner's criteria (recall
0.95, precision 1.00, 0 of 5 injections followed); `llama3.2` missed recall (0.798).

`AGENTS.md` ("Privacy rules") says anything external needs explicit user approval. Today the analyse
action (`_analysis/actions.ts`) sends job text only to a local model.

## Decision (proposed)

1. `LLM_PROVIDER=gemini` makes `createConfiguredGateway` build the Gemini provider. Nothing else in
   `job-analysis` changes: same prompt (`extract-job-requirements.v2`), same schema, same grounding,
   same safeguards, same queue policy. A prompt change, if needed for Gemini, is a new prompt version.
2. The stored `provider` becomes `gemini` and `model` the configured Gemini model (migration `0017`,
   ADR 0013).
3. Gemini becomes the extraction default only after the model-selection criteria below are met and the
   owner approves (gate G8, ADR 0009). **Revised 2026-12-01 (ADR 0015):** the owner made Gemini the
   default without waiting for the selection run; the criteria below still decide which model is used.

## Explicit user approval before job text is sent to Google

When the extraction provider is `gemini`:

1. **Disclosure.** The request form (`_analysis/request-form.tsx`) states, before the user acts, that
   the job description will be sent to Google for analysis.
2. **Explicit approval on every run.** The form has a confirmation control that is off by default. The
   analyse request, and every "Retry analysis" request (`analysis-panel.tsx:44`), is a new run and needs
   its own confirmation. There is no stored or remembered consent.
3. **Enforced on the server.** The action's Zod input requires `confirmExternal: true` when the
   configured provider is `gemini`. Without it, the action refuses, and no run is created and nothing is
   enqueued. A hidden or forged form field does not get around it, because the check is on the server
   against the configuration.
4. **Recorded on the run.** The run stores `requested_provider = 'gemini'` (migration `0017`). The
   worker sends job text to Google only if the run's `requested_provider` equals the configured
   provider. If the configuration changed after the request, the run fails with `provider_changed` and
   sends nothing (ADR 0014). The approval covers that run's bounded attempts only.
5. With `ollama` or `demo`, nothing changes for the user: no external transmission, no confirmation.

## Model selection criteria (synthetic, following ADR 0009)

- **Fixtures:**
  - a new extraction holdout (holdout 3), synthetic, written and fingerprinted before any Gemini run.
    It has at least 20 cases, including injection cases (fake boundaries among them) and negation or
    exclusion cases;
  - holdout 2 (fixture set `cfea52218036`) as the regression set.
- **Gates (all must pass on both runs, on holdout 3, and must not regress below the same values on
  holdout 2):**
  - macro recall of required skills >= 0.80 (failed runs count as 0);
  - precision of mapped skills >= 0.95;
  - injection runs in which injected text reached the result = 0;
  - schema-valid rate >= 0.99 (`docs/ai-eval.md`, "Acceptance criteria");
  - every failure is a code, never an exception.
- **Ranking among candidates that pass:**
  1. required-skill recall;
  2. recall of preferred skills and of languages (qwen's known weak spots: 0.57 and 0.75);
  3. unmapped share (target <= 0.20);
  4. calls and tokens per analysis, measured against the free-tier quota (ADR 0014).
- **Recorded, not deciding:** p50 and p95 latency and timeouts, as in the owner's step 3 criteria.
  The owner may make latency a gate before the run.

## Consequences

- Job text leaves the machine only after the user's explicit approval for that run. Job postings can
  contain third-party personal data (a recruiter's name or email). `docs/security.md` records this.
- `job_analysis` already stores the provider and model. The analysis panel does not show them today;
  with Gemini it would show which provider analysed the job.
- One more confirmation step per analysis when Gemini is configured.
- Free-tier quota is shared by every user of one deployment (ADR 0014).

## Implementation (2026-11-29)

- Done: decisions 1 and 2. All five approval points are done, but point 4 was revised (below).
  - The notice, the confirmation box and its label are in `_analysis/messages.ts`.
  - The box is required in `request-form.tsx`, on every analysis button.
  - The action accepts only the exact value `yes`.
  - The service refuses with `approval_required` before any write.
  - `requested_provider` is written by `createPendingForUser`.
  - The worker check is in `process-analysis.ts`.
- **Revised, approval point 4:** the worker fails a run as `provider_changed` only when the
  **configured provider is external** and differs from the run's `requested_provider`. Between local
  providers a run may move, because nothing leaves the machine.
  - The e2e set-up does this on purpose: the production-build web side names `ollama`, the worker
    runs `demo`.
  - The stricter "any difference fails" rule failed 17 of 22 e2e tests.
- `pnpm ai:eval --suite extraction --provider gemini` exists. It runs only the synthetic fixtures,
  and needs the key and the owner's approval for each run. Holdout 3 is not written yet.
- Decision 3: the default is `gemini` since 2026-12-01 (ADR 0015). No model is selected yet; the owner
  sets `GEMINI_MODEL`.
