# syntax=docker/dockerfile:1.7

FROM node:22-slim AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate

COPY package.json pnpm-workspace.yaml tsconfig.json tsconfig.node.json ./
COPY packages/core/package.json packages/core/
COPY packages/node/package.json packages/node/
COPY packages/tgcloud/package.json packages/tgcloud/
RUN pnpm install --frozen-lockfile || pnpm install

COPY packages/ packages/
RUN pnpm --filter @channel-pilot/node build
RUN pnpm --filter @channel-pilot/node deploy --prod /prod

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Run as unprivileged user with a writable data directory only.
RUN useradd --system --uid 10001 --create-home app \
 && mkdir -p /app/data \
 && chown -R app:app /app

COPY --from=builder --chown=app:app /prod/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/packages/node/dist ./dist

USER app
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--no-warnings=ExperimentalWarning", "dist/cli.js", "start"]
