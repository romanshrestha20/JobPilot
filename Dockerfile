# syntax=docker/dockerfile:1

# One image, three roles chosen by the command: web (default), worker, migrate.
# See docs/deployment.md. No secret is read or stored at build time.

FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Placeholders so environment validation passes while Next.js collects pages. They are set for
# this one command only, are not used at runtime, and do not reach the final image's environment.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    BETTER_AUTH_URL=http://localhost:3000 \
    BETTER_AUTH_SECRET=build-time-placeholder-not-used-at-runtime-0000 \
    LLM_PROVIDER=ollama LLM_MODEL=build-placeholder \
    pnpm build

# The worker and the migration script run TypeScript through tsx (a dev dependency) against the
# same source, so node_modules is kept whole. Smaller than a standalone build is not worth a
# second code path for the worker.
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 3000
# `init: true` in Compose forwards SIGTERM; `next start` and the worker both drain on it.
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
