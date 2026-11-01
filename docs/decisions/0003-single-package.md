# ADR 0003: One package, modular monolith

- **Status:** Accepted (recorded 2026-10-30 from the code and earlier architecture notes).
- **Related:** `package.json`, `pnpm-workspace.yaml`, `docs/architecture.md`.

## Context

JobPilot is built by one person as one product: a web app, a worker process and shared infrastructure.
Splitting into workspaces or services would add build, versioning and deployment overhead before any
module needs to be deployed or reused separately.

## Decision

Keep a single Next.js package with feature modules under `src/features/`. There is one root
`package.json`; `pnpm-workspace.yaml` holds only pnpm build-script settings, not workspace packages. The
worker is a second process started from the same package (`pnpm worker`, `src/worker/index.ts`), not a
second package.

## Consequences

- Module boundaries are enforced by convention and tests, not by the package system: `boundary.test.ts`
  files read source imports and fail on a forbidden one (`docs/architecture.md`, "Allowed imports").
- One dependency set, one lockfile, one CI pipeline. A module cannot be versioned or deployed alone.
- The worker needs the `react-server` condition to import `server-only` modules
  (`tsx --conditions=react-server` in the `worker` script) and loads its own environment.
- If a module must later be extracted, its `index.ts` and the ports in `application/` are the seam.
