# ADR 0020: Which AI provider may see which data, and what it takes to change that

- **Status:** Accepted 2026-12-03 by the owner (expanded P0: "Gemini remains the primary provider for
  currently approved AI operations … Gemini CV extraction and draft generation remain disabled pending
  separate privacy review and explicit approval. Ollama handles CV extraction and local drafts in P0").
  It records how the existing code enforces this; it adds no new mechanism.
- **Related:** ADR 0004, 0009, 0011, 0012, 0015, 0017; `src/lib/ai/index.ts`,
  `src/features/cv-import/boundary.test.ts`, `docs/security.md` ("AI features").

## Context

ADRs 0011, 0012, 0015 and 0017 each decide one AI path. The expanded P0 added a third model task
(`extract_cv_profile`) and a second module that sends candidate data to a model. The rules about which
provider may see what were spread over four ADRs, so this one states them in one place.

## Decision

1. **Three model tasks, two kinds of data.**

   | Task                       | Data sent                              | Gateway                                    | Providers allowed                        |
   | -------------------------- | -------------------------------------- | ------------------------------------------ | ---------------------------------------- |
   | `extract_job_requirements` | job text only                          | `createConfiguredGateway` (`LLM_PROVIDER`) | Gemini (primary, ADR 0015), Ollama, demo |
   | drafts (`job-drafts`)      | allowlisted profile fields and the job | `createLocalDraftGateway`                  | verified-local Ollama only               |
   | `extract_cv_profile`       | the text of the user's own CV          | `createLocalCvGateway`                     | verified-local Ollama only               |

2. **Candidate data never follows `LLM_PROVIDER`.** The two candidate-data gateways ignore it, have no
   Gemini code path and no cloud fallback, and check that the Ollama endpoint is local on every
   connection (`LocalModelRequiredError` before any data is read). Setting `LLM_PROVIDER=gemini`
   therefore changes job extraction only.
3. **Enforced by tests, not by convention.** `cv-import/boundary.test.ts` fails if the module reaches a
   model other than through `createLocalCvGateway`; `job-drafts/boundary.test.ts` fails if the drafts
   module uses the configured gateway or the demo provider (the worker hands it
   `createLocalDraftGateway`).
4. **Gemini CV extraction and Gemini drafts are disabled, not hidden behind a flag.** No environment
   key, feature flag or UI turns them on. Turning either on needs, in this order: a new ADR naming the
   fields sent; the owner's privacy and data-processing review (Google's terms for the paid API tier, data
   retention, region); a user-facing notice and per-use consent; and only then code. ADR 0012 stays
   blocked until then.
5. **Consent.** CV extraction runs only after the user ticks the consent box on upload, which says
   that the CV is read by a model running on JobPilot's own server and that results are suggestions
   (ADR 0017). Job extraction on Gemini keeps its per-request approval (ADR 0011).
6. **Model output is untrusted** on every path: validated against a versioned schema, capped, grounded
   in the source text where the task allows, and never written to the profile without the user's review.
   Prompts and model output are never logged (`src/lib/log.ts` is an allowlist).

## Consequences

- Adding a provider stays a gateway concern (ADR 0009), but a new provider can reach candidate data
  only by changing one of the two local gateways, which a reviewer sees and the boundary tests catch.
- CV extraction and drafts need a local Ollama in every environment where they run. Without one they
  fail visibly (`model_unavailable`); they never fall back to Gemini or a demo outside development and
  test.
