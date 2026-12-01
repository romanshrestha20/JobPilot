# ADR 0014: Quota, rate limits and reliability for a cloud provider

- **Status:** Accepted 2026-11-29 by the owner ("complete all the implementation of the phases as approved plans"); implemented for extraction the same day, see "Implementation" below.
- **Related:** ADR 0009, 0010, 0011, 0012, 0013, `src/features/*/domain/processing-policy.ts`,
  `src/features/*/application/process-*.ts`, `src/worker/index.ts:93-110`,
  `src/worker/analysis-worker.ts:106`, `src/lib/ai/errors.ts`.

## Context

- The owner's constraints: Gemini's free tier, **no paid API fallback**, no provider fallback.
- Free-tier limits (requests per minute and per day, tokens per minute) apply to the Google project,
  so all users of one deployment share them. The owner confirms the current limits and eligibility for
  their account; this ADR does not depend on specific numbers.
- Queue policy today:
  - 3 attempts per run (`ANALYSIS_MAX_ATTEMPTS`, `DRAFT_MAX_ATTEMPTS`);
  - backoff from 30 to 300 s (`processing-policy.ts`), `policy: "short"`;
  - `singletonKey` per analysis (`analysis-queue.ts:31`);
  - worker concurrency 1 (`analysis-worker.ts:106`).
- A retryable failure before the last attempt hands the run back to the queue. On the last attempt, the
  run fails with that failure's code (`process-analysis.ts:79-88`, `process-draft.ts:85`).
  `retries_exhausted` is used only for a redelivery past the limit with no cause recorded
  (`process-analysis.ts:91`, `process-draft.ts:94`).
- App limits: 20 analyses and 20 drafts per user per rolling 24 h (`analysis-state.ts:69`,
  `draft-state.ts:63`). A draft attempt makes at most 2 calls (ADR 0007), so one draft run can make up
  to 6 calls.

## Decision (proposed)

### Failure policy: same provider, bounded retries, then the task fails

1. **No provider fallback.** Every attempt of a run uses the run's `requested_provider` (ADR 0013) and
   the configured model for it. Nothing switches to Ollama, another Gemini model, a paid tier or the
   demo provider. If the configured provider differs from the run's `requested_provider`, the run fails
   at once with the permanent code `provider_changed`, and nothing is sent.
2. **Bounded retries on the same provider.** No SDK retries (`maxRetries: 0`, ADR 0010). The only
   retries are the existing pg-boss attempts: at most 3 per run, so at most 2 retries, with backoff from
   30 to 300 s. A draft run therefore makes at most 6 calls.
3. **Which failures are retried.** The existing `RETRYABLE_FAILURES` (`provider_unavailable`,
   `model_unavailable`, `timeout`, `invalid_output`; `analysis-state.ts:42-47`, `draft-state.ts:46`)
   plus `rate_limited` (below). Every other code fails the run on its first occurrence.
4. **Then the task fails.** When the last attempt fails, the run is stored as `failed` with that
   attempt's code (for example `rate_limited` or `timeout`). No further automatic attempt is made, and
   nothing is substituted. The user may start a new run ("Retry analysis", `analysis-panel.tsx:44`, or
   a new draft request). That new run needs a new explicit approval when it would send data to Google
   (ADR 0011, ADR 0012).

### Rate limits

5. **A new error code `rate_limited`** for HTTP 429, added to `AI_ERROR_CODES` with the message "The AI
   provider's usage limit was reached. Try again later." It is added to both `RETRYABLE_FAILURES`
   lists, both `FAILURE_CODES` lists, the failure-code constraints in `0017` (and `0018`), and the
   message maps `_analysis/messages.ts` and `_drafts/messages.ts`.
   - Alternative, with no new code: map 429 to `provider_unavailable`. Cheaper, but the user is told
     the provider "could not be reached", which is not true.
6. A daily-quota 429 is retried like a per-minute one. The attempts are bounded, so the cost is at most
   2 wasted calls per run, and the run then fails as `rate_limited`.

### Other settings

7. **Timeouts** stay `LLM_TIMEOUT_MS`, and job expiry stays derived from it
   (`analysisExpireInSeconds`, `draftExpireInSeconds`).
8. **Concurrency** stays 1 per queue, which keeps the per-minute rate low. Raising it is a separate
   decision.
9. **No global daily cap in P0.** The per-user limits stay. If one user can exhaust the shared quota in
   practice, a deployment-wide cap is a follow-up decision.

### Phase 5 tests (mocked SDK model or `fetch`, never Google)

- 429, 5xx, 401/403, 404 and a network error each give their code;
- abort and timeout give `timeout`, and the call does not outlive the gateway's timeout;
- malformed JSON, an empty object, a finish reason of `length` or a safety block give `invalid_output`;
- a schema-invalid answer is rejected by the gateway;
- after a Gemini failure, no Ollama call is made, and the reverse, on every attempt;
- a run whose `requested_provider` differs from the configuration fails with `provider_changed` and
  makes no call;
- a run that is rate-limited on every attempt makes exactly 3 attempts and ends `failed` with
  `rate_limited`;
- the API key, prompts and answers appear in no log line, error, result or queue payload.

## Consequences

- Users see an honest message when the free quota is used up.
- Two more codes (`rate_limited`, `provider_changed`) in the shared lists, the UI messages and the
  constraints.
- Under heavy use, analyses and drafts fail until the quota resets, by design: there is no paid or
  local fallback.

## Implementation (2026-11-29)

- Done:
  - decisions 2, 3, 4, 5, 6, 7, 8 and 9;
  - `rate_limited` is in `AI_ERROR_CODES`, the analysis failure and retryable codes, the constraint
    and the message map.
- **Revised, decision 1:** `provider_changed` applies only when the configured provider is external
  (see ADR 0011, "Implementation"). The rest holds:
  - no fallback;
  - no SDK retries (one request per call is tested);
  - at most 3 attempts on the same provider, then the run fails with its last code (tested for
    `rate_limited`).
- Drafts map `rate_limited` to `provider_unavailable`, because the draft codes do not change until
  ADR 0012. Only Gemini reports `rate_limited`, and drafts never use Gemini.
- Covered by Phase 5 tests: 429, 5xx, 401/403, 404, network error, abort, unfinished, non-JSON and
  oversized answers, continuation, the key never appearing in errors, and `provider_changed`.
  Schema-invalid answers were already covered by `gateway.test.ts`.
