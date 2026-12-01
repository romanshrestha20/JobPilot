# ADR 0010: Vercel AI SDK for the Gemini adapter only

- **Status:** Accepted 2026-11-29 by the owner ("complete all the implementation of the phases as approved plans"); implemented for extraction the same day, see "Implementation" below.
- **Related:** ADR 0009, `src/lib/ai/ollama-provider.ts`, `src/lib/ai/errors.ts`, `src/lib/ai/gateway.ts`.

## Context

The Ollama adapter is hand-written over `fetch` (`ollama-provider.ts:86-173`). It relies on things a
generic SDK would not give us: the local-only transport (`local-fetch.ts:46-94`), the window-full and
stop-reason checks (`ollama-provider.ts:69-75`), the response-size cap (`:30`, `:141`, `:165`) and
`redirect: "error"` (`:104`).

Neither `ai` nor `@ai-sdk/google` is installed (`package.json`). The project uses Zod `^4.6.5`, Node
`>= 22.12` and Next.js `16.4.6`.

## Decision (proposed)

1. Use the Vercel AI SDK (`ai` and `@ai-sdk/google`) **only** in `src/lib/ai/gemini-provider.ts`. A
   boundary test fails if any other file imports `ai` or `@ai-sdk/*`.
2. Keep the Ollama adapter as it is. The SDK is not used for Ollama: there is no official Ollama
   provider, and a community one would bypass the local-only transport and the completeness checks.
3. Before installing, check and record in this ADR: the exact versions (pinned, no range), that they
   accept Zod 4 and run on Node 22 in both the Next.js server and the `tsx` worker, and their licence.
4. Call settings, all explicit:
   - `maxRetries: 0`. The SDK retries by default; retries belong to pg-boss (`gateway.ts:58-60`), and an
     SDK retry would turn one queue attempt into several billed calls.
   - `abortSignal: request.signal`, `temperature: request.temperature ?? 0`,
     `maxOutputTokens: request.maxOutputTokens`.
   - The schema is the gateway's JSON Schema, passed with the SDK's JSON-schema helper. The gateway's
     own Zod check (`gateway.ts:121`) stays the only acceptance test, because Gemini supports a subset
     of JSON Schema and `.refine` rules (`requirements.ts:32`, `output.ts:21`) never reach a schema.
   - `apiKey` passed explicitly from the validated `env`, never read implicitly from the environment.
   - No base-URL override and no custom headers: requests go only to Google's API host.
   - Telemetry off (it would export prompts).
5. Error normalisation. The adapter throws only `AiError` with a code (`errors.ts:5-32`); no SDK message,
   status text or response body leaves it:

   | SDK outcome                                       | Code                                  |
   | ------------------------------------------------- | ------------------------------------- |
   | abort or timeout                                  | `timeout`                             |
   | network error, HTTP 5xx, 401, 403                 | `provider_unavailable`                |
   | HTTP 404 (unknown model)                          | `model_unavailable`                   |
   | HTTP 429 (rate or quota limit)                    | see ADR 0014                          |
   | no object, unparsable JSON, oversized answer      | `invalid_output`                      |
   | finish reason other than `stop` (length, safety…) | `invalid_output`                      |
   | prompt over the model's token budget              | `too_long` (preflight in the gateway) |

6. `promptTokenBudget` comes from the configured model's documented input limit, minus
   `OUTPUT_RESERVE_TOKENS`. The gateway's 30 000-character cap (`gateway.ts:29`) still applies.

## Approval gate (G1, ADR 0009)

- Nothing is installed until the owner approves the versions recorded under decision 3.
- `package.json` currently carries an uncommitted local change (`next dev -p 3002`) that is not to be
  committed. The dependency commit stages only the dependency lines and `pnpm-lock.yaml`.

## Consequences

- Two new runtime dependencies, used by one file.
- Unit tests use the SDK's mock language model or a mocked `fetch`; no test calls Google.
- An SDK upgrade can change error types; the mapping table is covered by tests, one per row.

## Alternatives considered

- **`@google/genai`** (Google's SDK): also suitable, one dependency. Rejected only because the owner
  chose the AI SDK; it remains the fallback choice if the version check in step 3 fails.
- **Plain `fetch`**, like the Ollama adapter: no dependency, but we would own Gemini's request and
  response format and its changes.

## Implementation (2026-11-29)

- **Versions (decision 3):** `ai` **7.0.173** and `@ai-sdk/google` **4.0.121**, pinned exactly.
  - Both were published 2026-11-13, chosen at least two weeks old to limit supply-chain risk; newer
    releases (7.0.184, 4.0.128) were days old.
  - Both are Apache-2.0, with peer `zod ^3.25.76 || ^4.1.8`; the project uses 4.6.5.
  - Both depend on the same `@ai-sdk/provider` 4.0.38 and `@ai-sdk/provider-utils` 5.0.81.
  - They run in the Next.js build and in the Vitest and `tsx` paths used by the worker tests.
- **Found in the installed SDK, and handled:**
  - `generateObject` is deprecated in v7, so the adapter uses `generateText` with
    `Output.object({ schema: jsonSchema(...) })`. `system` is now `instructions`.
  - Telemetry is **on by default**, recording inputs and outputs. The adapter sets
    `telemetry: { isEnabled: false }`, and a test checks it.
  - `ai` depends on `@ai-sdk/gateway`, so a plain string model id would route requests through
    Vercel's hosted gateway. The adapter only passes a Google model object, and a test checks it.
  - The Google provider continues long answers on its own (`CONTINUATION`), with no limit. A guarded
    `fetch` allows one request per call, to Google's API host only, with redirects refused. A second
    request is refused and the call fails as `invalid_output`.
  - The SDK wraps only Node's exact "fetch failed" error. The guarded `fetch` records any transport
    failure itself, so every network error maps to `provider_unavailable`.
- **Revised, decision 6:** `promptTokenBudget` is `null`. Gemini's context is far larger than anything
  the gateway's 30 000-character cap lets through, and no model is chosen yet.
