# ADR 0009: Multi-provider AI gateway (Gemini and Ollama)

- **Status:** Accepted 2026-11-29 by the owner ("complete all the implementation of the phases as approved plans"); implemented for extraction the same day, see "Implementation" below. **Gemini drafting with real candidate data is blocked** until
  ADR 0012 passes its privacy approval.
- **Related:** ADR 0004 (superseded only if ADR 0012 is accepted), ADR 0010 to 0014,
  `src/lib/ai/types.ts`, `factory.ts`, `gateway.ts`, `index.ts`, `docs/ai-architecture.md`,
  `docs/ai-eval.md`.

## Context

Every model call goes through `AiGateway.generateStructured` (`src/lib/ai/types.ts:71-73`). The gateway
checks the prompt size, applies the timeout, validates the answer against the caller's Zod schema and
logs only allowlisted fields (`gateway.ts:61-133`). Providers implement `LlmProvider` (`types.ts:39-50`);
today they are `ollama` and `demo` (`types.ts:7`).

There are two paths to a model:

- **Extraction** (`job-analysis/index.ts:13-16`) uses `createConfiguredGateway`, whose provider is
  `LLM_PROVIDER` (`index.ts:14-27`, `factory.ts:27-37`). It sends job text only.
- **Drafts** (`worker/index.ts:72-77`) use `createLocalDraftGateway`, which always builds a
  verified-local Ollama (`local-gateway.ts:49-62`). It sends allowlisted profile fields.

## Decision (proposed)

1. **Intended providers.** Gemini is the intended provider for **both** extraction and drafting.
   Ollama stays supported for both.
   - **Extraction** may switch to Gemini once ADR 0011's model-selection criteria are met and the
     owner approves the default change (gate G8). **Revised 2026-12-01 (ADR 0015):** the owner made
     Gemini the primary provider and the extraction default before the selection run; G8 is given
     for extraction, the selection run (G6) is still open and needs a budget.
   - **Drafting** stays on Ollama, as the **temporary default**, until ADR 0012 passes its privacy
     approval (gate G7). Only then may the drafting default change to Gemini (gate G8).
2. Add `gemini` to `ProviderName`. A Gemini provider implements the existing `LlmProvider` unchanged;
   `AiGateway` and its callers keep their signatures.
3. The provider is chosen **per purpose, by configuration only**:
   - extraction: `LLM_PROVIDER` (`ollama | gemini | demo`);
   - drafts: a new `LLM_DRAFT_PROVIDER` (`ollama | gemini`, default `ollama`); `gemini` is rejected by
     `env-schema.ts` until ADR 0012 is accepted.
4. **No fallback between providers** (detailed in ADR 0014). A failed Gemini call is never retried on
   Ollama or another model, and the reverse. This keeps `factory.ts:21-25` ("never substitutes") and
   `gateway.ts:58-60` ("no fallback to another provider") true. Retries stay with pg-boss, on the same
   provider.
5. **External transmission needs the user's explicit approval** on every run that sends anything to
   Google, enforced on the server and recorded on the run (ADR 0011 for job text, ADR 0012 for drafts).
6. Provider-specific request shaping moves into the provider. Today the gateway removes `$schema`
   for Ollama (`gateway.ts:31-36`); that line moves into `ollama-provider.ts`, and the gateway passes
   the plain JSON Schema to every provider.
7. Unchanged by this ADR: deterministic matching (`job-matching`, no gateway access,
   `job-matching/boundary.test.ts`); the code-written analysis summary and match explanation; queue
   payloads with ids only (ADR 0005); the demo provider rules (`demo-policy.ts`).
8. **Embeddings:** none are implemented. `EMBED_MODEL` is validated but unread (`env-schema.ts:37`),
   and pgvector is an extension only (`drizzle/0000_enable-pgvector.sql:2`). This ADR changes neither.
   "Keep BGE unchanged" therefore needs no work.

## Model selection by synthetic evaluation (rules shared by ADR 0011 and 0012)

No Gemini model is chosen in these ADRs. `GEMINI_MODEL` and `GEMINI_DRAFT_MODEL` have no default
(ADR 0013). A model is selected per purpose by the following method, and the result is recorded in
`docs/ai-eval.md` and as a revision of ADR 0011 or 0012.

1. **Candidates.** The Gemini models the owner's account can use on the free tier at evaluation time.
   The eval report lists each one by its exact model identifier before the first run.
2. **Synthetic data only.** No real job posting, profile or draft. Each purpose uses a new holdout,
   written and fingerprinted before any candidate runs, plus the existing holdouts as regression sets.
   No holdout case is used to change prompts, rules or settings until selection is done.
3. **Same conditions.** Every candidate and the baseline run with the same prompt version, schema,
   grounding and generation settings. The baseline is the current local model (`qwen2.5:7b-instruct`)
   on the same fixtures.
4. **Gates, then ranking.** A candidate must pass every gate of its purpose (ADR 0011, ADR 0012). Only
   candidates that pass are ranked, by the purpose's ranking order. If none passes, no Gemini model is
   selected for that purpose and its default stays as it is.
5. **Repeatability.** Two complete runs per candidate. Both must pass the gates; the worse value of the
   two is reported.
6. **Incomplete runs.** A run cut short by `rate_limited` or the free-tier quota is incomplete. It is
   neither a pass nor a fail, and a value that could not be measured is never reported as met
   (`docs/ai-eval.md`, "Acceptance criteria"). Runs may be spread over several days to fit the quota.
7. **Approval.** Each live run needs the owner's approval (gate G6). Adopting the selected model as a
   default is gate G8.

## Consequences

- One new provider file and a factory branch; the gateway's validation, limits and logging apply to
  Gemini without change.
- Configuration grows by one selector and the Gemini settings (ADR 0013).
- Provider names are stored in the database and guarded by CHECK constraints (`drizzle/0008:21`,
  `drizzle/0012:25`), and the approved provider is recorded per run, so migrations are needed
  (ADR 0013).
- A boundary test must show that `job-matching` still cannot reach any gateway, and that only
  `src/lib/ai/gemini-provider.ts` imports the SDK (ADR 0010).

## Approval gates (for ADRs 0009 to 0014)

Each gate is a separate, explicit approval by the owner. Approval of one does not extend to the next.

| Gate                 | What needs approval                                                                           | Rule                                            |
| -------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| G0 Architecture      | Accepting each of ADRs 0009 to 0014                                                           | this record                                     |
| G1 Dependency        | Installing `ai` and `@ai-sdk/google` at the versions recorded in ADR 0010                     | `AGENTS.md`: no new dependency without approval |
| G2 Environment files | Changing `.env.example` and `.env.production.example` (with `env-schema.ts` and `factory.ts`) | `AGENTS.md`: the three stay in sync             |
| G3 API key           | The owner creates the key and puts it in `.env`; Claude never edits `.env`                    | `AGENTS.md`: never edit `.env`                  |
| G4 Migration, keep   | Keeping the `pnpm db:generate` output for `0017` (and `0018`)                                 | `AGENTS.md`: keeping generated SQL              |
| G5 Migration, apply  | Applying them to the local development database; production is a deploy step                  | `AGENTS.md`, `docs/deployment.md`               |
| G6 Live evaluation   | Each run that calls Google, with synthetic fixtures only                                      | model-selection rules above                     |
| G7 Privacy           | Accepting ADR 0012 against its criteria; until then no candidate data goes to Gemini          | ADR 0012                                        |
| G8 Model and default | Adopting a selected model, and changing a purpose's default provider to Gemini                | decision 1 above                                |
| G9 Commit            | Each commit, without attribution trailers                                                     | `AGENTS.md`                                     |

## Alternatives considered

- **Automatic failover Gemini → Ollama:** rejected. It hides failures, makes results depend on which
  provider happened to answer, and for drafts would decide where candidate data goes at run time.
- **A provider per request chosen by the user:** rejected for P0; a configuration choice is simpler to
  reason about and to audit.
- **Naming a Gemini model now:** rejected. Free-tier model availability changes, and no candidate has
  been measured on this project's fixtures.

## Implementation (2026-11-29)

- Done: decisions 1, 2, 4, 5, 7 and 8 for extraction. `LLM_PROVIDER` accepts `gemini`.
- **Revised, decision 3:** `LLM_DRAFT_PROVIDER` is not added yet. A setting that could only be `ollama`
  adds nothing; it comes with ADR 0012.
- **Revised, decision 6:** not needed. The gateway already removes `$schema` for every provider
  (`gateway.ts:31-36`), and the Google provider accepts the rest of the schema.
- Gates: G0, G1, G2 and G4 passed with this approval. **G5 (apply `0017` to the local development
  database) was not done**: the command was blocked by a permission check, so the owner runs
  `pnpm db:migrate`. G3 (key), G6 (live evaluation), G7 (privacy) and G8 (model and default) are open.
