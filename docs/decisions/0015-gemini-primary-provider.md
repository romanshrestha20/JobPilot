# ADR 0015: Gemini is the primary AI provider

- **Status:** Accepted 2026-12-01 by the owner ("Gemini is the PRIMARY AI provider … Do not treat Ollama
  as the primary provider anymore"). This is gate G8 of ADR 0009 for extraction. It does not accept
  ADR 0012: Gemini drafting stays disabled.
- **Related:** ADR 0004, 0009, 0011, 0012, 0013, 0014, `src/lib/env-schema.ts`, `.env.example`,
  `.env.production.example`, `docs/deployment.md`.

## Context

ADRs 0009 to 0014 added Gemini to the multi-provider gateway, for job extraction only, with
`LLM_PROVIDER` defaulting to `ollama`. ADRs 0009 and 0011 said the extraction default would change to
Gemini only after a model-selection evaluation (ADR 0009, live runs under gate G6) and the owner's
approval (gate G8). The evaluation has not run: it makes calls to Google, and the owner has not set a
budget for them.

## Decision

1. **Gemini is the primary provider.** `LLM_PROVIDER` defaults to `gemini`, and the example environment
   files set it. Gemini is used for every operation it is allowed for. Today that is job-requirement
   extraction (the analysis); matching is deterministic and never calls a model.
2. **No fallback.** With `LLM_PROVIDER=gemini` (or unset), `GEMINI_API_KEY` and `GEMINI_MODEL` are
   required, and the app refuses to start without them. It never switches to Ollama on its own
   (ADR 0014).
3. **The gateway stays as it is.** No new abstraction: `createConfiguredGateway` already builds the
   configured provider. `ollama` and `demo` remain valid values, so a deployment can still run
   extraction locally, and further providers are added the same way (a provider in `src/lib/ai`, a
   value in `LLM_PROVIDER`, the three-file sync rule in `AGENTS.md`).
4. **Drafts stay on the local Ollama.** ADR 0004 remains in force for candidate data. ADR 0012 stays
   Proposed and blocked: Gemini drafting is disabled until a privacy review and the owner's explicit
   approval. There is no switch that turns it on; `LLM_DRAFT_PROVIDER` (ADR 0012) is not implemented.
5. **Approval per request stays.** Every analysis sent to Gemini needs the user's explicit
   confirmation, checked on the server (ADR 0011), and the worker refuses a run that was approved for
   another provider (`provider_changed`).
6. **Model selection is still open.** `GEMINI_MODEL` keeps no default. The owner sets it until ADR
   0009's selection run, which needs the owner's budget approval, picks one. No paid call is made
   without that approval.

## Consequences

- A fresh `.env` from `.env.example` needs `GEMINI_API_KEY` and `GEMINI_MODEL` before the app starts.
  This also applies to local integration tests that load the app environment. CI and the e2e suite
  set `LLM_PROVIDER` themselves and never call a model.
- A deployment that wants no external processing sets `LLM_PROVIDER=ollama` and `LLM_MODEL`.
- Drafts still need a loopback Ollama with `LLM_MODEL` or `LLM_DRAFT_MODEL`. Without one, drafts are
  refused (`local_model_required`) and the rest of the app works.
- Job descriptions leave the machine by default, and only after the user's per-request confirmation.
  Profile data never does (`docs/security.md`).
- The Gemini model has not been measured against the extraction gates (ADR 0011). The Ollama path's
  numbers (holdout 2, 6 of 6 criteria) do not carry over. The risk is accepted by the owner's decision
  and is listed in `docs/progress.md`.
