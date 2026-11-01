# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Claude Code

- Use a search or Explore subagent for broad greps so the main context stays small.
- The attribution line Claude Code suggests for commits does not apply here; the no-trailer rule in
  `AGENTS.md` wins.
- Before editing in a session that may overlap another, check `ps` for other `claude` processes.

## Running a subset of tests

`AGENTS.md` lists the suite commands. To narrow them (Vitest and Playwright pass arguments through pnpm):

- One unit file: `pnpm test src/features/job-drafts/domain/grounding.test.ts`
- One test by name: `pnpm test -t "part of the test name"`
- One integration file: `pnpm test:integration src/worker/analysis-worker.integration.test.ts`
- One e2e spec: `pnpm test:e2e e2e/analysis.spec.ts`

`pnpm typecheck` runs `next typegen` first, so it also works on a fresh checkout. Features that enqueue
work (analysis, drafts) only complete in the browser when `pnpm worker` runs next to `pnpm dev`.
