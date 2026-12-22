# ADR 0022: Cloud AI processing policy for candidate onboarding

- **Status:** Accepted 2026-12-16 by the owner. Cloud candidate-data processing remains disabled.
- **Related:** ADR 0004, 0009, 0011, 0015, 0017, 0020; `src/lib/ai/`.

## Context

The approved product direction names Gemini as primary and Groq as alternative, but provider selection
does not authorize sending personal candidate information to either provider. The current repository has
Gemini for job text and local Ollama for candidate data; Groq is not implemented.

## Decision

Create a separate candidate-onboarding gateway policy. It may call Gemini or Groq only after all of the
following exist: provider privacy/DPA review, retention and region review, owner approval, user-facing
notice, per-session consent, strict data minimization and automated boundary tests. Ollama remains an
optional local fallback and is disabled by default for this milestone unless explicitly enabled by the
approved runtime configuration.

The existing configured job-extraction gateway must not be reused for candidate data. No provider may
write profile data, access tools, fetch URLs or receive secrets. Candidate content, prompts and outputs
are never logged.

## Alternatives

- Treating `LLM_PROVIDER=gemini` as authorization: rejected because it conflates job text and candidate
  data.
- Adding Groq as an automatic fallback: rejected because a provider failure must not silently expand the
  data-processing boundary.
- Sending full profile and conversation history on every turn: rejected; send only the minimum context
  needed for the current question and review.

## Consequences

Release 1 may be blocked or manual-only until privacy approval is complete. A Groq adapter requires a
new provider implementation, configuration contract and provider-specific evaluation. Cloud deletion
cannot be represented as guaranteed unless the provider contract supports it.

## Security and testing

Boundary tests fail if onboarding reaches the configured job gateway, demo provider or an unapproved
provider. Tests use synthetic candidate fixtures only. Consent, provider policy, refusal and no-fallback
paths are integration-tested.

## Unresolved

Provider retention, regional processing, DPA terms, maximum cloud context and whether local Ollama is
enabled in Release 1 require explicit approval.
