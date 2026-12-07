FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/pmamm/package.json packages/pmamm/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @conviction/web... --ignore-scripts
COPY apps/web apps/web
RUN cd apps/web && ./node_modules/.bin/tsc -p tsconfig.json && ./node_modules/.bin/vite build

FROM caddy:2.10-alpine
COPY --from=build /app/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
