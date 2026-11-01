# ADR 0002: Drizzle ORM, not Prisma

- **Status:** Accepted (recorded 2026-10-30 from the code; the original decision date is not recorded).
- **Related:** `drizzle.config.ts`, `src/lib/schema.ts`, `src/features/*/schema.ts`, `drizzle/`.

## Context

The app needs typed PostgreSQL access, reviewed SQL migrations, CHECK constraints, composite foreign keys
and partial unique indexes, and an adapter for Better Auth. The repo names Drizzle as the choice (stack in
`CLAUDE.md`); an earlier planning document listed "Drizzle ORM instead of Prisma" as a decision to record.
It does not record the comparison, so the reasons below are the ones the code relies on.

## Decision

Use Drizzle ORM and Drizzle Kit. Each module owns its tables in `schema.ts`; `drizzle.config.ts` collects
`src/lib/schema.ts` and `src/features/*/schema.ts` (strict mode). Migrations are generated SQL files in
`drizzle/`, reviewed and applied only with the owner's approval.

## Consequences

- Schema, constraints and indexes live in TypeScript next to the module that owns the table; there is no
  central schema file for domain tables. Better Auth uses the same database through `@better-auth/drizzle-adapter`.
- Queries are the query builder plus `sql` for what it cannot express (advisory locks, `hashtextextended`).
  Repositories hide Drizzle from domain and application code (`docs/architecture.md`).
- pg-boss manages its own `pgboss` schema outside Drizzle ([ADR 0001](0001-pg-boss.md)).
- Drizzle error messages embed SQL and parameters, so every repository is wrapped in `guardRepository`
  (`src/lib/db-error.ts`).
- Switching ORM later would mean rewriting every repository; the port interfaces limit that to one layer.
