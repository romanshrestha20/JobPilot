# ADR 0028: Cloud-first provider architecture

- **Status:** Accepted direction; implementation staged behind the Phase A-F approval gates.
- **Date:** 2026-12-17
- **Related:** ADR 0009, 0010, 0011, 0012, 0014, 0015, 0020, 0022; `src/lib/ai/`.

## Context

The owner cannot reliably run local AI models on the development MacBook. Ollama must therefore not
be a required runtime dependency. JobPilot still needs a provider-independent gateway, deterministic
grounding and matching, and test-only demo/mock providers.

## Decision

Gemini is the primary cloud provider and Groq is the secondary cloud provider. Both are adapters behind
the existing `LlmProvider` and `AiGateway` contracts. Providers make one bounded request, return only
parsed structured data, and never log prompts, outputs, credentials or personal data. The gateway keeps
schema validation, timeout ownership and sanitized error handling. There is no automatic provider
fallback: task routing chooses one provider before a run and a failure remains visible.

Ollama is optional during migration and is not a requirement of the target runtime. Demo/mock providers
remain available only in explicitly permitted automated-test/development contexts. Deterministic job
matching remains provider-independent.

Phase A adds the Groq adapter and factory contract without enabling it in persisted job-analysis
routing. Candidate-data cloud processing remains disabled until purpose-specific consent, minimization,
provider terms/retention/region review, owner approval and boundary tests are complete.

Phase B adds independent task-routing contracts and configuration. Migration `0027_provider_snapshots`
was rehearsed on the isolated test database, applied to the local development database after backup,
and adds immutable public-job routing metadata. Candidate-data routes resolve to `disabled` by default
and are not connected to cloud providers.

Phase C adds the additive `ai_consent` table through migration `0028_tense_zzzax`. Candidate workers
check the durable, owner-scoped consent row immediately before obtaining a gateway. Revocation therefore
blocks already-queued work after a worker restart. Cloud eligibility is separately gated by
`CANDIDATE_CLOUD_AI_APPROVED`; local Ollama compatibility is gated by `LOCAL_CANDIDATE_AI_ENABLED` and
is rejected in production. Synthetic E2E mode is test-only and cannot be enabled in development or
production.

## Consequences

- Future providers implement the gateway contract without business-logic changes.
- Provider selection becomes task-specific in Phase B; a global provider setting cannot authorize
  candidate-data processing.
- Database provider constraints and migrations change only in a separately approved phase.
- Candidate-data features must fail closed with a clear unavailable explanation while cloud processing
  remains unauthorized; they must not silently require or fall back to Ollama forever.

## Phased acceptance gates

1. **Phase A:** Groq contract and adapter tests pass; no runtime candidate-data route changes.
2. **Phase B:** task-specific routing is explicit, provider snapshots are persisted safely, and no
   unapproved provider is reachable from candidate-data modules.
3. **Phase C:** consent and privacy policy enforcement passes boundary/integration tests.
4. **Phase D:** each candidate-data task is separately approved and evaluated before enablement.
5. **Phase E:** Ollama code/configuration is removed only after all replacement paths pass acceptance
   tests and a separate migration approval.
6. **Phase F:** quality, latency, cost, reliability and provider-specific structured-output benchmarks
   meet release thresholds.
