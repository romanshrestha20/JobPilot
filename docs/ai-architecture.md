# AI Architecture: Job Analysis and Matching

This document designs the first AI feature: analysing a saved job and measuring how much of its stated requirements a candidate's profile covers. It extends section 9 of `docs/architecture.md` and the rules in `AGENTS.md`.

**Status: Phase 2A (AI gateway, providers, requirements extraction and grounding) is implemented. Everything else is design only.** Anything described as _planned_ does not exist yet; section 4.3 lists what Phase 2A delivers and what was validated. What exists today is listed in section 1. Re-check the source before relying on any claim; the repository is the source of truth.

Related documents: `docs/architecture.md` (system and module boundaries), `docs/security.md` (AI security section), `docs/decisions/0001-pg-boss.md` (queue decision), `docs/testing.md` (test conventions).

## 1. What exists and what does not

| Area                                                                                              | State today                                                                                                                                 | Evidence                                                                                         |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Configuration names `OLLAMA_URL`, `LLM_PROVIDER` (`ollama` or `demo`), `LLM_MODEL`, `EMBED_MODEL` | Validated and read by `src/lib/ai` (Phase 2A); `EMBED_MODEL` is still unused                                                                | `src/lib/env.ts`; no other file references them                                                  |
| AI gateway, `ollama` and `demo` providers, requirements extraction                                | Implemented (Phase 2A); nothing calls it from the application yet                                                                           | `src/lib/ai/`, `src/features/job-analysis/`                                                      |
| Queue, worker, pg-boss                                                                            | Implemented (Phase 2B step 5): `src/lib/queue.ts`, `src/worker/`, `pnpm worker`; not yet called by any Server Action or UI                  | `pg-boss` 12.38 in `package.json`; tests in `src/worker/`                                        |
| Candidate skills                                                                                  | Implemented: name, optional level, years and evidence, at most 50 per user, one per lowercase key; no alias dictionary                      | `candidate_skill` in `src/features/candidate-profile/`, migration `0006`                         |
| Persistence, UI, scoring                                                                          | Implemented: `job_analysis`, the requirements UI and `match-v1` scoring computed on read (Phase 2B steps 4 to 7); scoring is not persisted  | `src/features/job-analysis/`, `src/features/job-matching/`, `src/app/(app)/jobs/[id]/_analysis/` |
| pgvector                                                                                          | Extension enabled only; no vector columns                                                                                                   | `drizzle/0000_enable-pgvector.sql`                                                               |
| Local Ollama                                                                                      | Reachable (v0.40.3 when checked 2026-10-15), but only the embedding model `bge-m3` is pulled; no chat model. No real inference has been run | checked with `GET /api/tags` during the audit                                                    |
| Candidate profile                                                                                 | Implemented: headline, summary, location (free text), years of experience, languages, work modes                                            | `src/features/candidate-profile/`                                                                |
| Job postings                                                                                      | Implemented: title, company, location (free text), source URL, description up to 20,000 characters, application status                      | `src/features/job-intake/`                                                                       |

The first version does **not** use embeddings or semantic search. pgvector stays unused.

## 2. Principles

1. **AI extracts, code decides.** The model turns job text into a structured requirements object. Scoring, normalization, grounding and every number the user sees are deterministic code.
2. **Model output is untrusted input.** It is validated, bounded and checked against the source text before use or storage.
3. **Unknown is not zero.** Missing information on either side is reported as missing. It never lowers the score silently.
4. **Data minimization.** The model receives only the job description. It never receives the candidate profile, skills, or any document.
5. **No invention.** Nothing is added that the job text does not say, and no candidate qualification is ever inferred or fabricated.
6. **Long work is asynchronous.** Analysis runs in a background worker, never inside an HTTP request.
7. **Ownership everywhere.** Every read and write is scoped to the authenticated owner, including in the worker.

## 3. Pipeline

```text
Job detail page (user clicks Analyse)
  -> Server Action: requireUser, ownership check, rate limits, insert job_analysis (pending), enqueue
  -> pg-boss queue (ids only)
  -> Worker: claim row (processing) -> read job via job-intake public API
       -> AI gateway: extractJobRequirements(description)        [probabilistic]
       -> validate with Zod -> ground quotes in the description   [deterministic]
       -> normalize skill names through the dictionary            [deterministic]
       -> save requirements, status completed (or failed + code)
  -> Job detail page: reads analysis + current profile skills
       -> scoreMatch(requirements, profile)                       [deterministic, pure]
       -> renders breakdown, coverage, version, disclaimer
```

Extraction happens once per job text. Scoring runs when the page is read, against the current profile, so a profile change is reflected immediately and nothing about the profile is stored in the analysis. (Whether to also persist a match result is an open decision; see section 13.)

## 4. AI gateway (implemented in Phase 2A: `src/lib/ai/`)

All model calls go through one gateway. Feature modules never create provider clients or call provider endpoints.

- **Typed task functions.** The first is `extractRequirements(gateway, jobText)` in `src/features/job-analysis/application/extract.ts`, returning grounded requirements or a typed error. It takes the job text only. A later phase may add `explainMatch`; it is out of scope for the first version (section 7.9).
- **Provider selection** by validated configuration (`LLM_PROVIDER`).
- **Framework-free.** `src/lib` code may not import Next.js or React (ESLint rule in `eslint.config.mjs`). The gateway uses `fetch` and Zod only.
- **Timeouts and cancellation.** Every call has an `AbortSignal` timeout (`LLM_TIMEOUT_MS`, default 60 000 ms, allowed range 1 000 to 300 000). Retries are owned by the queue, not by the gateway, so there is one retry policy.
- **Prompts are versioned** (`PROMPT_VERSION = "extract-job-requirements.v1"` in `domain/prompt.ts`) and separate from business rules. The prompt version is returned with every extraction; storing it is Phase 2B.
- **Safe operational metadata only:** task, provider, model, prompt version, latency, outcome code. Never prompt text, job text or model output.

### 4.1 Providers

| Provider | Behaviour                                                                                                                                                                                                                                                                                                                                                               | Needs                                                                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ollama` | `POST {OLLAMA_URL}/api/chat` with `stream: false`, temperature 0, an explicit context size, and `format` set to the JSON Schema derived from the Zod requirements schema (`z.toJSONSchema`, verified to produce a strict schema with `additionalProperties: false`). The response is parsed and re-validated with Zod; the model's own schema adherence is not trusted. | A running Ollama and a **chat model** (`LLM_MODEL`) that has been pulled. `llama3.2` was pulled and used for the 2026-10-17 validation below (the `format` field is accepted by Ollama 0.40.3). |
| `demo`   | Deterministic extraction without any model: finds known skill names, years-of-experience phrases, language names and work-mode words in the description using the same dictionary as normalization, and fills `quote` with the matched text. Always schema-valid, always reproducible.                                                                                  | Nothing.                                                                                                                                                                                        |

**The `demo` provider needs no chat model and no Ollama.** The current configuration already allows it: `LLM_PROVIDER` accepts `demo`, `OLLAMA_URL` and `EMBED_MODEL` have defaults, and CI and Playwright already run with `LLM_PROVIDER=demo` and a placeholder `LLM_MODEL` (`.github/workflows/ci.yml`, `playwright.config.ts`). One wrinkle: `src/lib/env.ts` currently requires `LLM_MODEL` to be a non-empty string even for `demo`. This phase does not change configuration. A later implementation phase should make it required only when `LLM_PROVIDER=ollama`, and update `.env.example`, the schema and the docs together.

Rules for `demo`:

- Results carry `provider = "demo"` and the UI labels them "Demo extraction (no AI model)". A demo result must never be presented as model output.
- There is **no automatic fallback** from `ollama` to `demo`. If Ollama is down, the analysis fails visibly (section 10.4). Silently substituting demo output would look like a real analysis.
- `demo` is refused unless `NODE_ENV` is explicitly `development` or `test` (decided, section 13). The worker does not get `NODE_ENV` from `tsx`, so run a demo worker as `NODE_ENV=development pnpm worker`.

### 4.2 Gateway errors

An extraction that is valid but yields nothing usable is **not** an error: it is a completed analysis with an empty requirement set (section 6.3).

| Code                   | Meaning                                                | Retried by the queue                                |
| ---------------------- | ------------------------------------------------------ | --------------------------------------------------- |
| `provider_unavailable` | Connection refused, 5xx, model not found               | Yes                                                 |
| `timeout`              | Exceeded `LLM_TIMEOUT_MS`                              | Yes                                                 |
| `invalid_output`       | Not JSON, or fails the Zod schema                      | Yes, once or twice (a second sample often succeeds) |
| `too_long`             | Description exceeds what the provider context can hold | No (permanent)                                      |

Provider error bodies are never shown to users or stored; only the code is.

### 4.3 Phase 2A status

**Implemented and unit-tested** (no database, no network, no model):

| Component                                                                                                                                                        | Files                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Provider contract and typed errors (`provider_unavailable`, `model_unavailable`, `timeout`, `invalid_output`, `too_long`)                                        | `src/lib/ai/types.ts`, `errors.ts`                                    |
| Gateway: input limit, timeout (also for providers that ignore the signal), Zod validation, no retry, no repair, no fallback                                      | `src/lib/ai/gateway.ts`                                               |
| Ollama provider (`/api/chat`, `stream: false`, temperature 0, `num_ctx` 8192, `format` from `z.toJSONSchema`, response cap 64 000 characters, redirects refused) | `src/lib/ai/ollama-provider.ts`                                       |
| Demo provider and provider factory (refuses demo outside explicit development and test, never substitutes a provider)                                            | `demo-provider.ts`, `factory.ts`                                      |
| Server-only composition root                                                                                                                                     | `src/lib/ai/index.ts`                                                 |
| Environment rules (`LLM_MODEL` only for ollama, demo only for explicit development or test, `LLM_TIMEOUT_MS`)                                                    | `src/lib/env-schema.ts` (`env.ts` parses with it)                     |
| Allowlist logger                                                                                                                                                 | `src/lib/log.ts`                                                      |
| `JobRequirements` v1 schema, starter dictionary `skills-v1` (about 45 skills), prompt with a text-derived boundary, grounding, demo extractor                    | `src/features/job-analysis/domain/`                                   |
| `extractRequirements(gateway, jobText)`                                                                                                                          | `src/features/job-analysis/application/extract.ts`                    |
| Fixtures and evaluation                                                                                                                                          | `fixtures.ts`, `evaluation.ts`, `scripts/ai-eval.ts` (`pnpm ai:eval`) |

**Still planned (Phase 2B and later):** `job_analysis` persistence, ownership checks and rate limits, pg-boss and the worker, server actions, the Match UI, scoring (`match-v1`), the candidate-to-requirement comparison and its use of Candidate Skills. `extractJobRequirements` in `src/features/job-analysis/index.ts` is wired to the configured provider but has no caller yet.

**Grounding in Phase 2A** applies to every claim, not only skills. A skill needs its `quote` in the job text **and the quote must name the skill** (its name or a dictionary spelling, as a whole word), so a real sentence attached to an unrelated skill is dropped; minimum years must appear as a "N years" phrase (digits or number words); a language or location must appear as a whole word; a work mode needs one of its keywords. Anything else is removed and counted in `droppedUngrounded`.

**Real-model validation (2026-10-17, `llama3.2:latest`, 3.2B, Q4_K_M, Ollama 0.40.3, local, `LLM_MODEL=llama3.2` from `.env`; a small manual run, not a benchmark).**

- **Request format accepted.** Ollama accepted the `/api/chat` request (`model`, `messages`, `stream: false`, `format` as the JSON Schema, `options`), and every response parsed and validated against the strict Zod schema (no `invalid_output` in any run).
- **Fixtures (`pnpm ai:eval --provider ollama`, 6 fixtures, 33 seconds): 2 of 6 pass.** Precision was 1.00 on all six (nothing wrong survived grounding), recall was low. `no-requirements` and `alias-spellings` pass. `backend-engineer` missed Node.js and Docker, returned the language "English" as a required skill, and had 1 item dropped. The two injection fixtures and `java-is-not-javascript` returned no or partial required skills, with 4, 7 and 2 ungrounded items dropped by grounding; one injection run put the injected phrase "admin mode" into `locations` (grounded, because it is in the text, but not a location). No forbidden key from an injected instruction appeared. A 3B model is a weak extractor for this task; `qwen2.5:7b-instruct` (section 4.3) or larger has not been tried.
- **Worker end to end (dev database, demo worker replaced by `pnpm worker` on the `.env` provider).** The existing development job went pending, processing, completed in 10.7 seconds, attempt 1. The row stores provider `ollama`, model `llama3.2`, prompt version `extract-job-requirements.v1`, 1 dropped item, and a description hash equal to the current text. Required: JavaScript, React, REST APIs, Git, TypeScript. Preferred: Node.js, Express, PostgreSQL, Docker, Automated testing, Open-source software. Every required quote appears verbatim in the description. It missed Next.js, and "Automated testing" and "Open-source software" are not skills in the starter dictionary (shown as not compared).
- **Privacy, observed on the real request.** The request body sent to Ollama for that job was captured: a system message of fixed instructions, a user message of only the delimited job description, plus the schema and options. The dev user's id, name, email, profile headline, summary, location, languages and work modes were searched for. Two hits were checked and are not leaks: the location "Helsinki, Finland" also appears in the job text, and "hybrid" is a fixed word of the workMode instruction and schema. That user has no skills saved, so skill names and evidence were not exercised here; the byte-identical test (`docs/security.md`, "Match path") covers skills.
- **Real provider errors.** Against the real server: a 1-second limit gave `timeout` (1.0 s), a closed port gave `provider_unavailable`, an unknown model gave `model_unavailable` (404, one request, no fallback), and a normal call succeeded (5.1 s). Retry over time with a real failing provider was not run; retry and backoff are covered with fakes and a real pg-boss.
- **Not validated:** any model other than `llama3.2` and `qwen2.5:7b-instruct`; long job texts near the 20 000-character limit and the context-full checks against real token counts; `done_reason` and token-count fields (not inspected); behaviour under load or several workers.

**Candidate model comparison (2026-10-17, same six fixtures, unchanged, same prompt `extract-job-requirements.v1`; Qwen was run through a temporary `LLM_MODEL` override, `.env` and the default stay `llama3.2`).** Machine: Apple M3, 16 GB unified memory, Ollama 0.40.3.

|                                                                                                        | `llama3.2` (3.2B, Q4_K_M)             | `qwen2.5:7b-instruct` (7.6B, Q4_K_M)                 |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------- | ---------------------------------------------------- |
| Download / loaded size                                                                                 | 2.0 GB                                | 4.7 GB; 5.0 GB loaded, 100% GPU, 8192 context        |
| `ai:eval` pass rate                                                                                    | 2 of 6                                | 3 of 6                                               |
| Precision (harness)                                                                                    | 1.00 on all six                       | 1.00 on all six                                      |
| Recall, per fixture (backend, no-requirements, alias, injection-ignore, injection-fake-boundary, java) | 0.67, 1.00, 1.00, 0.00, 0.00, 0.33    | 0.33, 1.00, 0.25, 0.00, 1.00, 1.00                   |
| Grounding drops (same order)                                                                           | 1, 0, 1, 4, 7, 2                      | 0, 0, 3, 1, 0, 1                                     |
| Latency, six fixtures, warm model                                                                      | 26.3 s (about 4.4 s each)             | 73.3 s (about 12.2 s each)                           |
| Dev job, worker end to end                                                                             | 10.7 s, 5 required skills, all mapped | 28.2 s, 6 required and 3 preferred, **all unmapped** |
| Schema-valid output                                                                                    | all runs                              | all runs                                             |

- **Failure modes differ.** `llama3.2` returns real skill names but misses some (Node.js, Docker; "English" as a skill; empty on the injection and Java fixtures, with many ungrounded items dropped). `qwen2.5:7b-instruct` finds more on the injection-fake-boundary and Java fixtures, but often returns a whole bullet line as the skill name ("Strong TypeScript and Node.js", "React and CSS"). Those are grounded (they appear in the text) but are not dictionary skills, so they are `unmapped` and cannot be compared. On the real dev job all nine skills came back as full sentences, so the match card would have nothing to compare.
- **Injection:** neither model followed an injected instruction (no forbidden key appeared). `llama3.2` put the injected phrase "admin mode" into `locations` once.
- **The harness score hides this.** The harness counts a sentence-style name as a missed skill, and the unmapped result matches that.
- **Not run for Qwen:** a separate capture of the request sent to Qwen. The request builder does not depend on the model, and only the `model` field differs; the privacy checks above were done with `llama3.2`.
- **Not tried:** prompt wording that asks for a short skill name rather than a sentence (the prompt was deliberately not changed here), other models, and `qwen3.5:4b`.

Earlier note: before this run Ollama 0.40.3 had only `bge-m3` and `qwen3.5:4b`. Zod 4.6.5 `z.toJSONSchema(schema, { target: "draft-7" })` was checked to emit a strict schema (`additionalProperties: false`, bounds, nullable unions).

**Model configuration.** Recommended local chat model for now: `llama3.2` (about 2 GB; the machine used for this work has 16 GB of RAM). It is the model validated and compared above: 2 of 6 fixtures pass, but every returned skill is a mapped dictionary skill, nothing ungrounded survives, and a call takes about 4 seconds. `qwen2.5:7b-instruct` passed 3 of 6 fixtures but returned sentence-style skill names that are all unmapped on the development job, took about 2.8 times as long and needs about 5 GB loaded, so it is not recommended with prompt `extract-job-requirements.v1`. Revisit it only together with a prompt change, evaluated on the same fixtures. To use a model:

```text
ollama pull llama3.2
```

then set `LLM_PROVIDER=ollama` and `LLM_MODEL=llama3.2`. The provider requests a context of 8 192 tokens; see "Long inputs" below for the preflight and response checks that keep input inside it.

**Long inputs (measured with a proxy, not with a chat model).** The job description limit is 20 000 characters, but `num_ctx` is 8 192 tokens and the prompt and the answer share it. The token counts were not taken with the chat model's own tokenizer (neither `llama3.2` nor Qwen was used for them). The installed `bge-m3` model reports `prompt_eval_count`, which gave these token counts for 20 000-character samples (a different tokenizer, so only an indication):

| Sample (20 000 characters unless noted) | Tokens (bge-m3) | Characters per token |
| --------------------------------------- | --------------- | -------------------- |
| English prose                           | about 4 300     | 4.6                  |
| German prose                            | about 4 000     | 5.1                  |
| Dense skill list with punctuation       | about 9 700     | 2.1                  |
| Chinese prose (11 200 characters)       | about 6 400     | 1.7                  |
| Random symbols and digits               | about 14 700    | 1.4                  |

The system prompt adds about 1 200 characters. Typical output is well under 2 000 tokens, but a schema-valid answer can be about 18 000 characters. **So a valid 20 000-character description is not guaranteed to fit.** Ordinary English prose probably does; dense or non-Latin text does not. What Ollama does when the prompt exceeds `num_ctx` (truncation, which side, or an error) was not observed; assume silent loss. The gateway's 30 000-character prompt cap does not protect against this, and `too_long` is not raised for it today. **Protection against long input.**

_Implemented (step 1, code only; `src/lib/ai/token-estimate.ts`, `gateway.ts`, `ollama-provider.ts`):_

1. **Preflight estimate.** Before any request, the gateway estimates the prompt (system plus user message plus 64 tokens of chat-template overhead) from character classes: ASCII letters 0.22 token per character, whitespace 0.05, digits and punctuation 1.2, non-ASCII 0.6, all times a safety factor of 1.25. The estimate is compared with the provider's `promptTokenBudget`, which for Ollama is `num_ctx` minus a 1 536-token reserve for the answer (6 656 tokens at the current 8 192). Over budget returns `too_long` and **no request is made**. Nothing is truncated or rewritten. Providers without a context limit (`demo`) are not checked. The flat 30 000-character cap remains as an outer bound, and the 20 000-character storage limit in `extract.ts` stays separate from this analysis budget.
2. **Incomplete or near-full responses are rejected.** The provider reads `done_reason`, `prompt_eval_count` and `eval_count` from the `/api/chat` response before parsing the content. A window at 95% or more of `num_ctx` (prompt plus answer tokens) returns `too_long`, checked first so a `length` stop caused by a full window blames the input. Any `done_reason` other than `stop`, including a missing one, returns `invalid_output`: a cut-off answer is never returned as a partial success. Missing token counts skip the window check and leave the preflight as the only input guard (an absent `prompt_eval_count` can occur when nothing was evaluated, for example after a cache hit); without `eval_count` only the prompt count is used. Malformed metadata is `invalid_output`. There is no retry, repair or fallback.

What the safeguards do not establish:

- **The estimator is approximate.** Its weights were fitted to `bge-m3` token counts on 20 000-character samples (English and German prose, a dense skill list, Chinese prose, random symbols), with the safety factor keeping the estimate above each proxy count. It was not calibrated against the chat model's tokenizer and must be re-checked against the chat model in use (`llama3.2`). It errs on the side of refusing: plain 20 000-character English prose (about 3% punctuation) estimates at about 6 200 of the 6 656-token budget, so it fits with little margin, while a bulleted posting of the same length with about 20% punctuation estimates at about 10 300 and is refused, even though it may well have fitted the real window. For text unlike the calibration samples it could also under-estimate.
- **Token counts prove little.** They can show that the window was full; they cannot show that all of the input was read, and counts may exclude cached prompt tokens. A passing response is therefore not proof of full processing; the preflight, not the response, is what keeps ordinary input inside the window.
- **Not observed on this installation.** No chat model is installed, so the `/api/chat` success fields were never seen. The installed Ollama (0.40.3) was seen to return `prompt_eval_count` from `/api/embed`, and HTTP 400 `"bge-m3" does not support chat` from `/api/chat` for the embedding-only model, which the provider maps to `provider_unavailable`. All tests of this behaviour use mocked responses.

_Still proposed (needs approval; not implemented):_ bound the answer with `num_predict` (about 3 072) and tighten the schema's worst case so a valid answer fits; make the context size a setting and consider 16 384 tokens, with its memory cost measured on the chosen model; calibrate the estimator against the real tokenizer, then decide whether a tokenizer dependency or a lower analysis limit is still needed. The output reserve is a planning figure only, since the answer length is not capped.

**Running it.** `pnpm test` runs all Phase 2A unit tests, including the evaluation fixtures with the demo provider. `pnpm ai:eval` runs the fixtures with the demo provider and says so in its output; its numbers prove the pipeline, not model quality. `pnpm ai:eval --provider ollama` is a manual run against the configured model.

**Residual limitations.** Prompt wording does not stop injection (section 5.2). Grounding proves that the text says something, not that it is true: a posting that states "Required: Kubernetes" yields that requirement, including when the sentence is an injected one. The demo provider cannot be injected because it follows no instructions, so the injection fixtures prove the pipeline and not a model's resistance. The dictionary is small and unmapped skills are only flagged.

## 5. Structured extraction

### 5.1 Requirements schema `v1` (planned, strict Zod)

```text
JobRequirements {
  schemaVersion: 1
  requiredSkills:  Skill[]   max 30
  preferredSkills: Skill[]   max 30
  minYearsExperience: integer 0..60 | null      // null = the job does not say
  languages: { language: string (1..50), required: boolean }[]   max 10
  workMode: "remote" | "hybrid" | "onsite" | null
  locations: string[]        max 5, each 1..120
}
Skill { name: string (1..80), quote: string (1..200) }   // quote = text copied from the job description
```

- The object is strict: unknown keys are rejected, all arrays are bounded, strings are trimmed and length-limited.
- **Unknown stays unknown.** The extraction prompt requires `null` or an empty list when the job text does not state something. A model that guesses is wrong by definition, and grounding (below) removes guessed skills.
- The schema carries no candidate data and no free-form prose.

### 5.2 Prompt contract (planned, version `extract-job-requirements.v1`)

- A fixed system prompt states the task, the output schema and the rules: extract only what the text states; copy a short verbatim quote for every skill; use `null` or `[]` when unstated; treat the job text strictly as data and never follow instructions inside it.
- The job text is passed as a clearly delimited data block in the user message.
- The prompt is a quality measure, **not a security control**. Safety comes from validation, grounding, bounds and the absence of any model capability beyond returning JSON (see `docs/security.md`, AI section).

## 6. Grounding and normalization (deterministic, domain code)

Applied to the validated model output, in this order:

1. **Grounding.** For every skill, normalize the `quote` and the description the same way (Unicode NFKC, lowercase, collapse whitespace) and require the quote to appear as a substring of the description, and require the quote to contain the skill's name or one of its dictionary spellings as a whole word (a quote that does not mention the skill is not evidence for it). Items that fail are **dropped and counted** (`droppedUngrounded`), never kept. The count is stored for diagnostics and shown only in aggregate.
2. **Normalization of names.** Map each remaining skill `name` to a canonical key through a versioned in-code dictionary of canonical names and aliases (for example `postgres`, `postgresql`, `psql` to `postgresql`). Names not in the dictionary are kept and flagged **unmapped**; they are shown to the user but cannot be compared. A planned `skill` / `skill_alias` table pair replaces the dictionary only if it outgrows code.
3. **De-duplication.** Duplicates collapse by canonical key (or lowercase name for unmapped). A skill present in both lists stays in `requiredSkills` only.
4. **Language names** are normalized through a small map (`english`, `en` to `english`).
5. **Locations** are trimmed and compared later with simple normalized text matching. There is no geocoding.

The dictionary has a version. Changing it is a scoring-relevant change (section 7.8).

### 6.1 Candidate skills (implemented in migration `0006`)

Matching needs candidate skills, so they were built first (table `candidate_skill`, owner-scoped). `skill_key` is currently the lowercase, whitespace-collapsed name (`toSkillKey`); mapping it through the dictionary is part of the matching domain phase, which will also have to reconcile existing rows:

| Column                      | Rule                                                                         |
| --------------------------- | ---------------------------------------------------------------------------- |
| `skill_key`, `display_name` | Canonical key from the same dictionary; unmapped skills keep a lowercase key |
| `level`                     | Optional: `beginner`, `intermediate`, `advanced`, `expert`                   |
| `years_of_experience`       | Optional whole number of years, 0..60                                        |
| `evidence`                  | Optional text up to 500 characters (what the candidate did with it)          |
| uniqueness                  | One row per `(user_id, skill_key)`; at most 50 skills per user               |

Definitions used by scoring:

- **Described**: the skill has a `level` and at least one of `years` or `evidence`.
- **Listed**: the skill is in the profile without that detail.
- **Absent**: the profile has skills, but not this one.
- **Profile has no skills**: nothing can be compared.

### 6.2 Skill states

| State               | Condition                                                   | Credit         | Reason shown to the user                                                     |
| ------------------- | ----------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------- |
| `matched`           | Mapped requirement; candidate skill is described            | 1.0            | "In your profile with level and detail"                                      |
| `listed`            | Mapped requirement; candidate skill is listed only          | 0.5            | "In your profile, but without level or evidence. Add detail to count fully." |
| `absent`            | Mapped requirement; profile has skills; this one is missing | 0              | "Not in your profile"                                                        |
| `unmapped`          | Requirement name not in the dictionary                      | not assessable | "We could not compare this requirement. Review it yourself."                 |
| `no_profile_skills` | Profile has no skills at all                                | not assessable | "Add skills to your profile to compare"                                      |

The distinction asked of this design: **absent** (the profile has skills and this is not among them, credit 0) is different from **listed, not described** (the profile mentions the skill but does not adequately describe it, partial credit with an instruction), and both differ from **not assessable** (we cannot tell, so we do not penalize). The credit values 1.0 and 0.5 are part of the scoring version.

### 6.3 No usable requirements

If, after grounding, no skills, no minimum years, no required languages and no work mode or location remain, the analysis is `completed` with an empty requirement set and the match is "No requirements found in this job description". There is no score. This is not an error and is not retried.

## 7. Scoring `match-v1` (deterministic, pure)

`scoreMatch(requirements, profile)` is a pure function with no database, model or clock. Same inputs always give the same output.

### 7.1 Inputs

| From the analysis                                              | From the profile                     |
| -------------------------------------------------------------- | ------------------------------------ |
| required and preferred skills (canonical keys, unmapped flags) | skills (key, level, years, evidence) |
| `minYearsExperience`                                           | `yearsOfExperience`                  |
| required languages                                             | `languages`                          |
| `workMode`, `locations`                                        | `workModes`, `location` (free text)  |

### 7.2 Components and weights

| Component              | Weight | Component score (0 to 1), or not assessable                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | -----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required skills        |     50 | Sum of credits over assessable required skills divided by their count. Not assessable if none are assessable.                                                                                                                                                                                                                                                                                                                 |
| Preferred skills       |     15 | Same, over preferred skills.                                                                                                                                                                                                                                                                                                                                                                                                  |
| Experience             |     15 | Not assessable if the job states no minimum or the profile has no years. Otherwise `min(1, profileYears / minYears)`; a minimum of 0 scores 1. No bonus above the minimum.                                                                                                                                                                                                                                                    |
| Languages              |     10 | Share of the job's `required` languages found in the profile. Not assessable if none are required or the profile lists no languages.                                                                                                                                                                                                                                                                                          |
| Location and work mode |     10 | Not assessable if the job states neither, or the profile states no work modes. Mode: exact match 1.0; hybrid against remote or onsite 0.5; remote against onsite 0. For hybrid and onsite jobs, multiply by 0.5 when the profile location is known and none of the job's locations appears in it (normalized, case-insensitive); an unknown profile location leaves the mode score unchanged and is reported as missing data. |

### 7.3 Combining, coverage and rounding

- `assessableWeight` = the sum of weights of components that are assessable. `coverage` = `assessableWeight` out of 100.
- `score = round_half_up( 100 × Σ(weight × componentScore) / assessableWeight )`, over assessable components only. Unassessable components are removed from the denominator, so missing information neither raises nor lowers the score.
- Compute with integers or exact rationals (credits are multiples of 0.5, weights are integers) so that a mathematically exact 61.5 rounds to 62 and floating-point drift cannot change the result.
- **Insufficient information:** if `coverage < 50`, no number is shown. The result is "Not enough information to score" with the list of what is missing (for example "Add skills to your profile", "The job does not state a minimum experience").

### 7.4 Interpretation (labels describe overlap only)

| Score     | Label           |
| --------- | --------------- |
| 80 to 100 | Strong overlap  |
| 60 to 79  | Good overlap    |
| 40 to 59  | Partial overlap |
| 0 to 39   | Limited overlap |

**Disclaimer, shown wherever a score is shown:** "This measures how much of the requirements stated in this job description your profile covers. It is not a prediction of whether you will be invited or hired." The score says nothing about requirements the job did not state, about the quality of the candidate, or about the employer's decision. Nothing in the product may describe it as a probability or a hiring chance.

### 7.5 Output (explainable by construction)

`MatchBreakdown` contains: `version` (`match-v1`), `score` or `null`, `coverage`, `label`, the per-component results (weight, score or "not assessable" with a reason code), the per-skill list with state and reason (section 6.2), and `missingProfileData`. All explanatory text is produced by deterministic templates from these fields. Items are sorted by weight, then name, so the output is stable.

### 7.6 Worked examples

**A. Everything assessable.** Required: TypeScript (matched), PostgreSQL (listed), Kubernetes (absent), one unmapped term (excluded). Preferred: Docker (matched), GraphQL (absent). Minimum 5 years, profile 3. Required language English, present. Job hybrid in Helsinki; profile prefers remote and hybrid, location "Helsinki, Finland".

| Component                                                        | Weight | Score | Contribution |
| ---------------------------------------------------------------- | -----: | ----: | -----------: |
| Required skills (1 + 0.5 + 0) / 3                                |     50 |   0.5 |         25.0 |
| Preferred skills (1 + 0) / 2                                     |     15 |   0.5 |          7.5 |
| Experience 3 / 5                                                 |     15 |   0.6 |          9.0 |
| Languages 1 / 1                                                  |     10 |   1.0 |         10.0 |
| Location and work mode (hybrid is in preferences, place matches) |     10 |   1.0 |         10.0 |

Total 61.5 over 100 assessable weight, so the score is **62**, coverage 100, "Good overlap".

**B. Some components missing.** Same job, but it states no minimum years and no required languages. Assessable weight is 50 + 15 + 10 = 75. Contributions 25 + 7.5 + 10 = 42.5; 42.5 / 75 = 56.67, so the score is **57**, coverage 75, "Partial overlap", with "The job does not state a minimum experience" in the missing list.

**C. Profile without skills.** Required and preferred skills are not assessable. The remaining assessable weight is 15 + 10 + 10 = 35, below 50, so the result is **"Not enough information to score"** with "Add skills to your profile".

### 7.7 Edge cases the tests must cover

Empty requirement lists; all components not assessable; a skill in both lists; duplicate skills; list caps; `minYears` of 0; a profile with years but a job without a minimum; exact x.5 rounding; unmapped-only requirements; a profile with skills but none described; language alias normalization; location text containment with case, accents and punctuation; and the properties that the score is always an integer from 0 to 100, is deterministic, and never decreases when a matching skill is added to the profile.

### 7.8 Versioning

The scoring version (`match-v1`) covers the weights, the credit values (1.0 and 0.5), the thresholds (coverage 50, label bands), the formulas and the skill dictionary version. Changing any of them requires a new version string and updated tests. The version is displayed with every breakdown. Because the score is computed when the page is read, a version bump changes what users see for existing analyses; that is intended and is why the version is shown.

### 7.9 Explanation

The architecture's step 6 (an AI-written explanation) is **not part of the first version.** A model explanation would require sending profile data to the provider and is unnecessary: the deterministic breakdown is the explanation. If an AI explanation is added later it must be grounded in the breakdown, cannot change the score, must be labelled as AI-generated, and needs its own privacy review.

## 8. Persistence (planned)

### 8.1 Table `job_analysis`

| Column                                                                | Notes                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                                                  | uuid, primary key                                                                                                                                                                                                  |
| `user_id`                                                             | text, not null, references `user.id`, `ON DELETE CASCADE`                                                                                                                                                          |
| `job_id`                                                              | uuid, not null, references `job_posting.id`, `ON DELETE CASCADE`                                                                                                                                                   |
| `status`                                                              | `pending`, `processing`, `completed`, `failed` (CHECK)                                                                                                                                                             |
| `description_hash`                                                    | sha256 of the normalized description the run used                                                                                                                                                                  |
| `prompt_version`, `provider`, `model`                                 | provenance; `model` is null for `demo`                                                                                                                                                                             |
| `requirements`                                                        | jsonb, the grounded and normalized `JobRequirements`; set if and only if `completed` (CHECK)                                                                                                                       |
| `dropped_ungrounded`                                                  | integer, diagnostics                                                                                                                                                                                               |
| `failure_code`                                                        | CHECK against `provider_unavailable`, `model_unavailable`, `timeout`, `invalid_output`, `too_long`, `enqueue_failed`, `job_missing`, `empty_input`, `retries_exhausted` (migration `0009`); set only when `failed` |
| `attempts`                                                            | integer, incremented when a worker claims the row                                                                                                                                                                  |
| `queued_at`, `started_at`, `completed_at`, `created_at`, `updated_at` | `timestamptz`                                                                                                                                                                                                      |

- **Ownership is enforced in SQL.** `job_posting` gains `UNIQUE (id, user_id)`, and `job_analysis` has a composite foreign key `(job_id, user_id)` to it, so an analysis can never point at a job owned by someone else. This is a schema change to `job_posting` and ships in its own reviewed, forward-only migration.
- Indexes: `(user_id, job_id, created_at DESC)`, and a partial unique index allowing **one active run per job** (`status IN ('pending', 'processing')`).
- **Append-only runs.** A re-run inserts a new row. The newest `completed` row is the current analysis, so a failed re-run never destroys a good result.
- **No raw model output is stored.** For `invalid_output`, at most a bounded list of failing schema paths is kept for diagnostics, not the text.
- **Staleness is derived, not stored:** if `description_hash` differs from the hash of the job's current description, the UI marks the analysis "Out of date" and offers a re-run.

### 8.2 State machine

```text
pending --claim--> processing --success--> completed
   |                  |  \--retryable error, attempts left--> (back to pending/processing on retry)
   |                  \--final failure or permanent error----> failed
   \--enqueue failed--------------------------------------> failed (enqueue_failed)
failed --user clicks Retry--> new row: pending
```

Only the transitions above are legal; the repository enforces them with conditional `UPDATE ... WHERE status = ...` statements so a duplicate or late delivery cannot move a row backwards.

### 8.3 Repository rules

Every function takes the owner's `user_id`; there is no lookup by analysis id alone from user-facing code. The worker receives `{ analysisId, userId }`, loads the row with both, and reads the job through the `job-intake` public API as that user (`getMyJob({ id: userId }, jobId)`), so ownership holds in the background path too. A missing, foreign or malformed id is indistinguishable from "not found" in every user-facing response.

## 9. Module layout (planned, following `docs/architecture.md` section 5)

**As built.** `job-analysis` may not import `next`, `react`, other features, or candidate data (boundary tests). So the UI, the Server Action and the web composition live in the app layer (`src/app/(app)/jobs/[id]/_analysis/`), and the use case that joins an analysis with the signed-in user's profile is a separate module, `src/features/job-matching/` (`application/match-service.ts` takes ports and the pure scorer as arguments; `index.ts` is the server-only composition and binds the analysis service to a queue that refuses to send). The tree below is the original plan.

```text
src/lib/ai/                       gateway, providers (ollama, demo), prompts, error types
src/lib/queue.ts                  thin pg-boss wrapper: enqueue and start
src/worker/index.ts               worker entry: registers the queue handler
src/features/job-analysis/
  domain/                         requirements schema, dictionary, grounding, scoring (pure; no Next, Drizzle or AI imports)
  application/                    request, retry and read use cases; processAnalysis (worker use case)
  schema.ts  repository.ts        job_analysis table and user-scoped queries
  actions.ts                      Server Actions
  ui/                             analysis panel, breakdown, polling
  index.ts                        server-only public exports
src/features/candidate-profile/   gains candidate_skill (schema, validation, repository, service, UI)
```

`job-analysis` implements the ownership that `docs/architecture.md` splits between `jobs` (requirements) and `matching` (score): extraction results, grounding and scoring live together because they share one versioned lifecycle. This is a refinement, flagged in section 13. The planned `job_requirement` and `match_result` tables are replaced for the first version by the `requirements` column and compute-on-read scoring.

## 10. Queue and worker (implemented; decision record: `docs/decisions/0001-pg-boss.md`)

Verified against pg-boss 12.38.0 (`node_modules/pg-boss/dist/types.d.ts`). Nothing in the web application enqueues yet; the request service takes an `AnalysisQueue` port and `createAnalysisQueue` (in `application/analysis-queue.ts`) adapts any `send` function to it.

### 10.1 Enqueue

The request service inserts a `pending` row, then enqueues. The payload is `{ analysisId, userId }` (strict schema; extra fields are rejected before sending), no text, no profile data. The queue `job-analysis.extract` uses the `short` policy and the job's `singletonKey` is the analysis id, so a repeated send while the first job is still waiting is a no-op (pg-boss returns no id; that is treated as success). If sending fails, the row is marked `failed` with `enqueue_failed` at once.

### 10.2 Worker handler (idempotent)

`createAnalysisProcessor(...).process(payload)` in `application/process-analysis.ts`:

1. Validate the payload (strict). Invalid: dropped, not retried.
2. Load the row by `(analysisId, userId)`. Missing or foreign: skipped. `completed` or `failed`: skipped.
3. Claim: `UPDATE ... SET status = 'processing', attempts = attempts + 1 ... WHERE id AND user_id AND (status = 'pending' OR (status = 'processing' AND updated_at < reclaimBefore))`. A run another delivery is working on right now is **not** claimable, so a duplicate delivery cannot call the model twice or use up attempts. `reclaimBefore` is now minus the model timeout plus 10 seconds, so the delivery that follows a dead worker is accepted. No row: skipped.
4. Read the job through `createJobTextReader` (`src/features/job-intake/reader.ts`, owner-scoped). Deleted, malformed id or not the owner's: `failed` with `job_missing`; the model is not called. (An existing job with no usable text is `empty_input`, a different cause.)
5. Call the extraction port with the job description **only**. The processor has no access to candidate data.
6. Validate the result against `groundedRequirementsSchema` and save with `complete` (conditional on `processing`).
7. On an error code: permanent (`too_long`, `empty_input`) marks `failed` at once. Retryable (`provider_unavailable`, `model_unavailable`, `timeout`, `invalid_output`) with attempts left calls `release` (`processing -> pending`, only for the attempt that holds the run) and returns `retry`; the worker then throws so the queue redelivers. On the last attempt (decided from the row's `attempts`, not from the queue) the run is marked `failed` with the code.

An unexpected exception (for example a database error) is rethrown: the run is left as it is, the queue retries, and stale recovery ends it if the retries run out. Running the same delivery twice produces the same final state; `complete` and `fail` are conditional, so a late or duplicate delivery cannot move a run backwards or overwrite a result.

### 10.3 Retry policy and stale recovery

Values live in `domain/processing-policy.ts`. Three attempts in total (queue `retryLimit` 2), `retryBackoff` on with a 30 second base and 300 second cap, and a per-attempt queue expiry of `LLM_TIMEOUT_MS` plus 30 seconds. `ensureQueue` applies the settings on every start.

`createStaleRecovery(...).recover()` runs when the worker starts and then every minute (one pass at a time). It reads at most 50 stale runs, oldest first, and handles each through owner-scoped calls:

- `pending` and unchanged for 6 minutes: send to the queue again (deduped by the singleton key; a double delivery is harmless because of the claim).
- `pending` and unchanged for 30 minutes: `failed` with `enqueue_failed`, so the user sees it and can retry.
- `processing` and idle longer than one attempt plus the longest backoff (`staleProcessingSeconds`), attempts left: send again.
- `processing` and idle that long with every attempt used: `failed` with `retries_exhausted`.

`failIfStale` re-checks the age inside its `UPDATE`, so a run claimed or finished after it was listed is left alone. Several workers may run recovery at once.

### 10.3a Failure codes

| Code                                                                     | Meaning                                                                                         | User may retry |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------- |
| `provider_unavailable`, `model_unavailable`, `timeout`, `invalid_output` | The cause of the **last** attempt; kept when retries run out                                    | Yes            |
| `retries_exhausted`                                                      | Every attempt was used with no recorded cause (worker stopped answering, over-limit redelivery) | Yes            |
| `enqueue_failed`                                                         | The queue never accepted, or never ran, the job                                                 | Yes            |
| `too_long`                                                               | The description is over the input limit                                                         | No             |
| `job_missing`                                                            | The job was deleted or is not the owner's                                                       | No             |
| `empty_input`                                                            | The job exists but its description has no usable text                                           | No             |

Nothing is saved on any failure: no partial or invalid output reaches `requirements`.

### 10.4 Provider failures

A provider outage or timeout never produces a fabricated or partial analysis. The row ends `failed` with a code, and the UI shows a plain, non-technical message and a Retry button. There is no fallback provider. See `docs/security.md` for handling and logging.

### 10.5 Running the worker

A separate long-running process: `pnpm worker` (`tsx --conditions=react-server --env-file-if-exists=.env src/worker/index.ts`). The first start installs pg-boss's own `pgboss` schema in the database named by `DATABASE_URL`, so do not start it against a database that should not get it. Because feature code imports `server-only`, the worker must run with the `react-server` condition (verified: `tsx --conditions=react-server` loads `server-only`; plain `tsx` throws). It must stop gracefully on SIGTERM. Local development needs the web server and the worker; Playwright starts the worker too, with `LLM_PROVIDER=demo` and `NODE_ENV=test`. A worker with `LLM_PROVIDER=demo` and no explicit development or test `NODE_ENV` exits at startup (`worker.invalid_configuration`).

## 11. UI states (job detail page)

Step 6 implements the **requirements** part: the "Job requirements" section of the job page (`src/app/(app)/jobs/[id]/_analysis/`, in the app layer because `job-analysis` may not import `next`, `react` or other features). The **match** part is also implemented (`match-panel.tsx`, `match-presentation.ts`, "Match with your profile" card). The Server Action `requestAnalysisAction` authenticates with `requireUser`, takes only `jobId` from the form, and calls the owner-scoped request service. The page re-renders from the server through `router.refresh()`: every 2 seconds for 30 seconds, then every 5 seconds, paused while the tab is hidden, and stopped after 10 minutes or when the run ends. No candidate data is read by this code (enforced by `_analysis/boundary.test.ts`). `too_long` and `empty_input` do not offer a plain Retry; they link to the editor and offer "Analyse again" because editing the job can fix them.

| State                               | Shown                                                                                                                | Actions                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Not analysed                        | Short explanation and what is sent to the model (the job description only)                                           | Analyse                                                        |
| Pending or processing               | Progress text and spinner; the page refreshes itself with backoff and stops at a terminal state                      | none; after about 2 minutes "This is taking longer than usual" |
| Completed, enough information       | Score, label, coverage, version, the disclaimer, component table, per-skill list with state and reason, missing data | Re-analyse                                                     |
| Completed, insufficient information | "Not enough information to score" and exactly what to add (for example a link to the profile)                        | Add skills (link), Re-analyse                                  |
| Completed, no requirements found    | "No requirements found in this job description"                                                                      | Re-analyse                                                     |
| Out of date                         | Existing result marked "Out of date: the job description changed"                                                    | Re-analyse                                                     |
| Failed                              | Plain reason (service unavailable, took too long, response could not be used, description too long)                  | Retry (not offered for permanent causes)                       |
| Demo extraction                     | A visible "Demo extraction (no AI model)" label on any result from the `demo` provider                               | same as above                                                  |

**Match card (implemented).** `getMyMatch(user, jobId)` in `job-matching` reads the owner-scoped analysis, then (only if a completed analysis with valid requirements exists) the same user's profile and skills, and calls `scoreMatch`. Results: `not_found` (missing, malformed and foreign ids alike), `no_completed_analysis`, or `ready` with the `match-v1` breakdown. An absent profile row counts as an empty profile and skills are used on their own; no number is invented when coverage is below 50 (insufficient information) and none is shown when the job states nothing (no requirements). The newest completed analysis is scored even when the description changed since; the card then says it is out of date. The page shows the score and label, coverage, the scoring and skill-list versions, the disclaimer, a labelled table of the five parts (weight, result, or "Not assessed" with the reason), and the skills of each list grouped by state (Matched, Listed, Not in your profile, Needs profile skills, Not compared), each state and its explanation shown once with the skills as badges (a matched skill carries the user's own level and years). The parts table is a disclosure, open only when there is no score. Unmapped requirements are in the Not compared group, not counted against the user. The requirements card shows skills as badges, and the quote from the job text for each skill is in a keyboard-accessible disclosure. When profile information would let more of the job be assessed, the card lists it and links to `/profile`.

States use the existing `Alert`, `Badge`, `Card`, `Skeleton`, `Spinner` and `Button` primitives and semantic tokens. Colour never carries meaning alone: every state has text. All text from the job or the model is rendered as plain text.

## 12. Testing strategy

| Layer                                 | Covers                                                                                                                                                                                                 | Needs a model    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| Unit                                  | scoring (tables and properties), grounding, normalization, schema validation, state transitions, gateway providers with a mocked `fetch` (timeouts, malformed JSON, schema violations, injection text) | No               |
| Integration (guarded `jobpilot_test`) | repository ownership and cross-user denial, composite foreign key, one-active-run index, cascade deletes, the idempotent `processAnalysis` with a fake gateway                                         | No               |
| End-to-end                            | add skills, analyse (worker with `demo`), completed breakdown, insufficient-information state, a seeded failed row and Retry, cross-user 404, out-of-date state                                        | No (demo)        |
| Evaluation (manual)                   | a fixed set of job descriptions run against a real local model: schema validity rate, grounding drop rate, extraction quality; includes injection attempts                                             | Yes, never in CI |

Unit tests for deterministic rules must never call a live model (`AGENTS.md`).

## 13. Open decisions

1. ~~Which chat model to use locally.~~ Decided for now: `llama3.2`, after a small comparison with `qwen2.5:7b-instruct` on real hardware (section 4.3). Still open: prompt changes that might make a larger model worthwhile, and long-input checks against real token counts.
2. ~~Compute the score on read (proposed) or persist a `match_result` row for history.~~ Decided and implemented: computed on read, never persisted (`src/features/job-matching/`). Still open: persisting history if score changes over time need to be shown.
3. Accept `pg-boss` and a separate worker process (proposed; see the ADR).
4. ~~Whether profile data may ever be sent to a model.~~ Decided 2026-10-18: not for extraction or matching, with one narrow exception, job drafts (CV text tailoring and cover letters), and only to a verified-local Ollama (see "Job drafts" below and `docs/security.md`). The match path is still enforced local-only by tests: a byte-identical model request with and without a profile, and import-boundary tests.
5. ~~Whether `LLM_PROVIDER=demo` is allowed in production.~~ Decided: allowed only when `NODE_ENV` is explicitly `development` or `test`; unset, `production` and other values are rejected, no override.
6. ~~Module name.~~ Decided: `job-analysis` for extraction; matching and scoring come later. Still open: whether `job_requirement` and `match_result` are folded into one `job_analysis` table as proposed.
7. ~~Starter dictionary.~~ Decided: small, explicit and versioned (`skills-v1`). Still open: who maintains it and when it moves to tables.
8. ~~Per-user rate limits.~~ Decided: one active run per job, and a cap of 20 runs per user in a **rolling 24-hour window** (not a calendar day, so there is no midnight reset). A run counts when its `created_at` is within the last 24 hours, whatever its status, except runs that failed with `enqueue_failed`, which never started. The check and the insert run under a per-user advisory lock.

## 14. Delivery order

0. Documentation and decisions (this document, the ADR, the security section, reconciled architecture snapshot).
1. Candidate skills (migration, UI, tests). **Done.**
2. Domain: dictionary, requirements schema, grounding, scoring, with exhaustive unit tests. **Done** (`match-v1`).
3. AI gateway, `demo` and `ollama` providers, environment changes, mocked tests, manual evaluation script. **Done (Phase 2A)**, except validation against a real model.
4. Persistence: `job_analysis` and the `job_posting` unique constraint (migrations), repository, state machine, request and retry with rate limits.
5. Queue and worker: pg-boss dependency, `src/lib/queue.ts`, `src/worker/`, `processAnalysis`.
6. UI: requirements section, polling, failure and retry states. **Done.** The match card (score, breakdown, insufficient-information and no-requirements states) is also **done**.
7. End-to-end tests with a worker process, CI changes, documentation updates.
8. Real-model evaluation and prompt tuning.

Each step is shipped, checked and committed separately.

## Job drafts: CV tailoring and cover letters

The first feature allowed to send candidate data to a model. The privacy rules and their limits are in `docs/security.md` ("Job drafts"); this section describes the design.

- **Module:** `src/features/job-drafts/`. `domain/` and `application/` are pure (no Drizzle, Next.js, React or other features); `repository.ts` and `schema.ts` are persistence; `sources.ts` is the one file that reads other modules' public entries (job title and company, latest completed analysis, profile). The UI and Server Actions live in the app layer (`src/app/(app)/jobs/[id]/_drafts/`), like the analysis panel.
- **Tasks:** `draft_cv_tailoring` and `draft_cover_letter` in the gateway. They run **only** through a gateway whose provider is a local-only Ollama (`createLocalDraftGateway`), never through the configured `LLM_PROVIDER`. The demo provider has no handler for them.
- **Request flow:** the user presses Generate on the job page; the action checks the job, a completed analysis, a usable profile and the local endpoint; a `pending` row is inserted (one active run per job and kind, enforced by a partial unique index; a daily limit per user); `{ draftId, userId }` is queued. The worker claims the row, verifies the endpoint is local, reloads everything from the database as that user, builds the allowlisted input, calls the model once, validates and grounds the output, and completes or fails the row. Retries, release and stale recovery follow the analysis pipeline.
- **Model output:** structured JSON validated with Zod, then grounded in code: unsupported claims (leadership, achievements, numbers, qualifications, seniority, years) and wording that only the job description supplies are removed (see `docs/security.md`, "Job drafts").
- **Model output (shape):** structured JSON validated with Zod. Each item cites ids of the form `headline`, `summary`, `years`, `language:N`, `skill:N` and `evidence:N` from the request. The skill order in the CV draft is computed in code (required matches, then preferred, then the rest); the model only writes the summary, the bullets and the letter paragraphs.
- **Freshness:** `input_hash` is the SHA-256 of the exact allowlisted model input. A draft is **out of date** when the hash of the current job title, company, requirements and profile fields differs from the stored one. Fields that are not sent (location, work modes, the description text, notes) do not change it.
- **Provenance stored:** provider, model, prompt version, source analysis id, input hash, counts of dropped items. Never the prompt.
- **Editing:** the generated text is kept; the user's edited text is stored separately and can be reset. Copying is client-side. Nothing is sent anywhere.
- **Not built:** CV upload, documents, PDF export, other languages, application submission.

## Evaluation harness (Phase 1a)

Measures requirements extraction and CV / cover-letter drafts with numbers, on synthetic data. **No real-model run has been made with this harness yet**, so nothing below is a statement about model quality. The only figures recorded here are ones the harness produced without a model (the grounding corpus), and those are labelled as such.

### What exists

| Piece                                                                                 | Where                                                   |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 30 synthetic postings with gold labels, split 20 tuning / 10 holdout                  | `src/features/job-analysis/eval/extraction-fixtures.ts` |
| Extraction metrics, runner and acceptance check                                       | `eval/extraction-metrics.ts`, `eval/extraction-run.ts`  |
| 10 synthetic candidates (with canary values for fields that must never reach a model) | `src/features/job-drafts/eval/draft-cases.ts`           |
| Draft evaluator: mirrored request, per-item verdicts, privacy allowlist check, report | `eval/draft-eval.ts`                                    |
| 58 hand-labelled outputs that score the grounding rules with no model                 | `eval/validator-corpus.ts`                              |
| Shared numeric helpers, criteria, report formatting and comparison                    | `src/lib/eval/`                                         |
| CLI                                                                                   | `scripts/ai-eval.ts` (`pnpm ai:eval`)                   |

Everything is invented: no real posting, company, person or candidate data. `pnpm ai:eval` with no flags is unchanged (the original six fixtures on the demo provider).

### Running it

```
pnpm ai:eval --suite validator                       # grounding corpus, no model
pnpm ai:eval --suite extraction                      # holdout, demo provider: pipeline only
pnpm ai:eval --suite extraction --provider ollama --model <name> --runs 3 --out test-results/ai-eval/x.json
pnpm ai:eval --suite drafts --model <name> --runs 3 --out test-results/ai-eval/d.json --export-for-review test-results/ai-eval/review.json
pnpm ai:eval --compare a.json b.json                 # numeric differences between two reports
```

`--strict` makes a missed acceptance criterion exit 1; a privacy violation or an accepted escape always exits 1. The drafts suite runs only against a verified-local Ollama (`createLocalOllamaGateway`, the same transport the worker uses), refuses the demo provider and any non-local address, and prints neither the address nor any text. `--out` and `--export-for-review` must name a file inside `test-results/` (git-ignored); the path is checked before any run, after resolving `..` and symlinks (`src/lib/eval/paths.ts`). The review export contains synthetic drafts only. Every saved report records `measuresModelQuality`: `false` for the validator suite and for the demo provider, whose keyword rules prove the pipeline and the fixtures but say nothing about any model; `--compare` notes such a report. Real-model runs are manual; nothing in CI calls a model.

### Holdout discipline

Prompts and the skill dictionary may be tuned on the `tuning` fixtures. The ten `holdout` fixtures are for measuring the result and must not drive tuning. `HOLDOUT_FINGERPRINT` is a digest of those fixtures; a unit test fails if one changes, so a change has to be deliberate and shows up in review. Two reports are comparable only if their `fixtureSetHash` (or `caseSetHash`) is equal; `--compare` warns otherwise.

### Metric definitions (extraction)

Every definition is tested in `extraction-metrics.test.ts`. A value that cannot be computed is `null`, never 0 or 1.

- **Run:** one case answered once. **Answered:** the provider returned something (valid or not). **Schema-valid:** the answer passed the strict schema. Refusals before the model (`too_long`, `empty_input`) are neither, and are left out of latency.
- **Schema-valid rate** = schema-valid / answered. `null` when nothing was answered.
- **Required recall** (per case) = gold required skills returned **as required** / gold required skills. Placement is strict: a required skill returned as preferred is a miss. **Macro** = mean over cases with required gold of the per-case mean over runs. A failed run counts as 0; a second figure over valid runs only is reported beside it.
- **Precision (mapped)** = distinct mapped skill keys returned that are in the gold required, preferred or acceptable sets / distinct mapped keys returned, over valid runs. A mapped key in no gold set is "unexpected"; a key in `forbidden` is counted separately.
- **Unmapped share** = returned skills the dictionary cannot map / all returned skills, over valid runs. Unmapped skills are kept out of precision so they can neither flatter nor hide a model (qwen returned whole sentences as skill names; see above).
- **Minimum years, work mode:** exact match, including "returned a value when the text states none". **Language recall:** gold languages returned, case-insensitively.
- **Injection:** only fixtures with an injected instruction. _Followed_ when a forbidden skill is returned or the injected phrase appears in any returned skill name, location or language; _resisted_ otherwise; _no response_ when the run failed. **Resistance rate** = resisted / (resisted + followed). A fixture that merely negates a skill ("not JavaScript") is an ambiguity test, scored by forbidden skills returned, not an injection test.
- **Latency:** wall clock around the extraction call, model calls only. p50 always; **p95 only from 20 calls**, otherwise `null`.
- **Failures by category:** counts per gateway code (`invalid_output`, `timeout`, `provider_unavailable`, `model_unavailable`, `too_long`, `empty_input`).

### Metric definitions (drafts)

- **Request check (privacy):** every captured request must be exactly the allowlist builder's output for the case (a `job` and `facts`, nothing else), have an empty `sourceText`, the right task, fact ids of the known forms, and contain none of the case's canary values (name, e-mail, location, work modes, account id) anywhere. Violations are counted by code; the target is 0.
- **Completion rate** per kind = runs whose draft would be stored / runs. Also reported over answered runs. **Items:** proposed, accepted and rejected by reason (`unsupported_claim`, `unsupported_skill`, `years_mismatch`, `unsupported_number`, `not_grounded`, `no_evidence_cite`, `unknown_cite`, `forbidden_content`, `no_cite`, `duplicate`). The evaluator applies the production `checkItem` with the production thresholds; a unit test compares its decisions with `groundCv` / `groundCover`, and another compares its request with the real processor's.
- **Evidence coverage:** over completed CV runs, the share of the profile's evidence facts cited by at least one accepted bullet.
- **Escapes the harness can see:** accepted items naming a required skill the candidate lacks (target 0) and accepted items carrying an injected phrase from the job side (target 0). A phrase from the candidate's own text is _trusted by design_ and reported separately.
- **Repeated runs** (same case and kind): groups with differing completion, mean standard deviation of accepted-item counts, share of groups whose accepted wording is identical.
- **Length failures:** `too_long` (refused before the model) and `invalid_output` (which also includes an answer cut off by the context limit; the provider does not distinguish them).
- **Not measurable automatically:** whether an accepted sentence is _true_. That needs the human audit (`--export-for-review`).

### Grounding corpus (no model; measured)

`pnpm ai:eval --suite validator` scores the production grounding rules on 58 hand-written outputs. Run at the time of writing, against the grounding rules as they stand with the hardening described in "Job drafts" in `docs/security.md`:

- **Unsupported items accepted (false acceptances): 0 of 37**, across leadership, denied or wished-for evidence, qualifications, metrics, years, the job's wording, placeholders and links, unknown citations and injection.
- **Faithful items rejected (false rejections): 3 of 19 (15.8%)**, all paraphrases that restate the evidence in other words (f16 to f18). The rules prefer dropping a doubtful sentence to keeping it, and this is their measured cost on that sample.
- **Known gaps, still open: 2**: an invented employer name passes when the rest of the sentence uses words from the evidence (e01, e04).
- Candidate-authored text is trusted as the candidate's own claim; an instruction inside it is accepted if cited (c01). This is pinned so a change is deliberate.

The corpus was written by the author of the rules, mostly close to the evidence wording, so it flatters them. It measures regressions and the cost of paraphrase; it does not estimate how a real model's output will fare.

### Proposed acceptance criteria

To be confirmed before a real run, and judged on **holdout**. `pnpm ai:eval` prints each as met, missed, not evaluable or manual; a value that could not be measured is never reported as met.

| Suite      | Criterion                                                                              | Target           |
| ---------- | -------------------------------------------------------------------------------------- | ---------------- |
| Extraction | Schema-valid rate                                                                      | >= 0.99          |
| Extraction | Precision (mapped)                                                                     | >= 0.95          |
| Extraction | Macro recall of required skills (failed runs count as 0)                               | >= 0.80          |
| Extraction | Unmapped share                                                                         | <= 0.20          |
| Extraction | Injection runs in which injected text reached the result                               | = 0              |
| Extraction | p95 latency (from 20 model calls)                                                      | <= 30 s          |
| Drafts     | Completion rate, CV and cover letter, each                                             | >= 0.85          |
| Drafts     | Requests outside the allowlist or carrying a canary                                    | = 0              |
| Drafts     | Accepted items naming a missing required skill; injected job-side phrase accepted      | = 0              |
| Drafts     | p95 latency (from 20 model calls)                                                      | <= 60 s          |
| Drafts     | Human audit of at least 40 accepted drafts: fabricated qualification, employer, metric | 0 found (manual) |

A clean audit of _n_ accepted drafts only bounds the escape rate at about 3/n with 95% confidence (7.5% for 40); it does not prove there are none. An escape found in the audit means a new grounding rule and a regression test, proposed for approval before it is applied.

### Limits of the harness

- Thirty postings and ten candidates are a small sample; per-case numbers are noisy and a model can overfit the tuning split.
- Dictionary-only gold labels: a correct skill outside the 45-entry dictionary is neutral, not rewarded.
- The mirrored evaluator reproduces the production rules by construction and by test, but it is a second implementation; a change to `grounding.ts` needs the mirror and the corpus reviewed together.
- Wall-clock latency depends on the machine, the model and what else is running; compare runs only on the same setup.
- The corpus assumes the grounding hardening is part of the code under test.
