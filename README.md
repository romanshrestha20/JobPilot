# JobPilot

An AI-assisted job-search tool. Keep a candidate profile, save job postings, have Gemini extract their
requirements (after you confirm each request), see a deterministic match score with matched skills and gaps, generate CV text and
cover-letter drafts for review, and track applications.

It is a modular monolith in one Next.js package. Gemini is the primary AI provider and sees job
descriptions only; CV and cover-letter drafts, which use profile data, run on a local Ollama so candidate
data stays on the machine. Nothing is applied for or sent on a user's behalf.

## Status

Under active development. What works today, what is in progress and what is planned:
[`docs/progress.md`](docs/progress.md). The code and tests are the source of truth.

## Getting started

Prerequisites: Node.js >= 22.12 (see `.nvmrc`), pnpm (version in `packageManager`), Docker, a Gemini API
key for job analysis, and Ollama for drafts.

```bash
pnpm install
cp .env.example .env     # then fill in the values; never commit .env
pnpm db:up               # PostgreSQL 17 + pgvector on port 5433
pnpm db:migrate          # apply migrations
pnpm dev                 # http://localhost:3002
pnpm worker              # second terminal: runs queued analysis and draft jobs
```

AI providers (ADR 0015):

- **Job analysis: Gemini, the default.** Set `GEMINI_API_KEY` and `GEMINI_MODEL` in `.env`; the app does
  not start without them while `LLM_PROVIDER=gemini`. Each analysis asks you to confirm before the job
  description is sent to Google. To keep analysis local instead, set `LLM_PROVIDER=ollama`.
- **Drafts: local Ollama only** (Gemini drafting is disabled until a privacy review). Install
  [Ollama](https://ollama.com), pull the model named by `LLM_MODEL` (`.env.example` uses
  `qwen2.5:7b-instruct`) and, if you set it, `LLM_DRAFT_MODEL`, and keep `OLLAMA_URL` on `localhost`.
  Drafts refuse to run against any other endpoint. Pages that do not call a model work without either.

### Optional Google sign-in

Create a **Web application** OAuth client in Google Cloud, then register the exact callback URI
`http://localhost:3002/api/auth/callback/google` for local development. In production, register
`https://your-public-origin/api/auth/callback/google`, where the origin exactly matches
`BETTER_AUTH_URL`. Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the deployment environment;
the credentials stay server-only and must never use a `NEXT_PUBLIC_` name. JobPilot keeps Google sign-in
disabled unless both are present. No migration, Google API scope, or refresh token is required.

Commands (tests, lint, type checks, migrations, evaluation): the table in [`AGENTS.md`](AGENTS.md).
Test suites and the test database: [`docs/testing.md`](docs/testing.md).

## Documentation

| Document                                             | Contents                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)                             | Rules, commands and module map for contributors and AI agents  |
| [`CLAUDE.md`](CLAUDE.md)                             | Claude Code notes on top of `AGENTS.md`                        |
| [`docs/architecture.md`](docs/architecture.md)       | Modules, allowed imports, data flows, shared code              |
| [`docs/conventions.md`](docs/conventions.md)         | How actions, repositories, errors and tests are written        |
| [`docs/progress.md`](docs/progress.md)               | Done, in progress, known issues, next                          |
| [`docs/roadmap.md`](docs/roadmap.md)                 | Product plan, phases P0–P3, current phase                      |
| [`docs/ai-architecture.md`](docs/ai-architecture.md) | AI gateway, extraction, scoring, drafts                        |
| [`docs/ai-eval.md`](docs/ai-eval.md)                 | Evaluation harness, criteria and real-model results            |
| [`docs/deployment.md`](docs/deployment.md)           | Production image, Compose stack, what was and was not verified |
| [`docs/security.md`](docs/security.md)               | Security and privacy model and its limits                      |
| [`docs/testing.md`](docs/testing.md)                 | Test suites, test database safety, CI                          |
| [`docs/DESIGN.md`](docs/DESIGN.md)                   | Design system and UI rules                                     |
| [`docs/decisions/`](docs/decisions/)                 | Architecture decision records                                  |
