FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/pmamm/package.json packages/pmamm/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @conviction/api... --ignore-scripts
COPY packages/pmamm packages/pmamm
COPY apps/api apps/api
COPY deploy/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh
RUN chmod 755 /usr/local/bin/api-entrypoint.sh && apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*
USER node
WORKDIR /app/apps/api
ENV API_HOST=0.0.0.0 API_PORT=8787 NODE_ENV=production
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/api-entrypoint.sh"]
