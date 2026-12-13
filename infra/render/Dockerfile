# syntax=docker/dockerfile:1.7
# Single-container demo image for free hosting (Render): the API and the web app
# run side by side, and the web app proxies /api/v1 to the API on localhost.
# Build context: repository root. Used by render.yaml.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Baked into the Next.js rewrites at build time.
ENV API_INTERNAL_URL=http://127.0.0.1:4000
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @school-erp/api... --filter @school-erp/web...
COPY apps/api apps/api
COPY apps/web apps/web
RUN pnpm --filter @school-erp/api build && pnpm --filter @school-erp/web build
RUN pnpm deploy --filter @school-erp/api --prod --legacy /out/api \
 && rm -rf /out/api/src /out/api/test /out/api/tsconfig*.json /out/api/Dockerfile \
 && cp -r apps/api/dist apps/api/prisma apps/api/prisma.config.ts /out/api/ \
 && mkdir -p /out/web && cp -r apps/web/.next/standalone/. /out/web/ \
 && cp -r apps/web/.next/static /out/web/apps/web/.next/static

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /out ./
COPY infra/render/start.sh infra/render/bootstrap.mjs ./
RUN mkdir -p /app/storage && chown -R node:node /app/storage && chmod +x start.sh
USER node
EXPOSE 10000
CMD ["./start.sh"]
