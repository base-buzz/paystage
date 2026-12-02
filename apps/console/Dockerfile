# syntax=docker/dockerfile:1.7
#
# The console as a plain Node container (Railway), not an OpenNext Worker bundle.
#
# Build from the **repository root**, not from apps/console: the app depends on
# `file:../../packages/*`, so the workspace packages must be in the build context.
#
#   docker build -f apps/console/Dockerfile -t paystage-console .
#   docker run --rm -p 3000:3000 -e PORT=3000 paystage-console
#
# The Worker build is untouched: `npx opennextjs-cloudflare build` still runs against
# `next.config.ts` from apps/console. This image only adds a second runtime.
FROM node:22-slim AS builder

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Workspace packages first: apps/console imports them through file: links and their
# dist/ output must exist before `next build` traces the standalone bundle.
COPY package.json package-lock.json tsconfig.base.json ./
COPY scripts ./scripts
COPY registry ./registry
COPY docs ./docs
COPY examples ./examples
COPY packages ./packages
RUN npm ci --ignore-scripts
RUN npm run build

# The console has its own lockfile and is not a root workspace, so it installs separately.
# apps/vouchguard is copied because the shared prebuild stamp writes both apps' generated
# build-info modules; the console build fails if the sibling path does not exist.
COPY apps/console ./apps/console
COPY apps/vouchguard ./apps/vouchguard
WORKDIR /app/apps/console
RUN npm ci --ignore-scripts

# Build metadata, never secrets. Railway supplies RAILWAY_GIT_COMMIT_SHA; CI can pass the
# other two so `/api/build` names the commit the image was built from.
ARG PAYSTAGE_BUILD_SHA
ARG PAYSTAGE_BUILD_AT
ARG RAILWAY_GIT_COMMIT_SHA
RUN npm run build

FROM node:22-slim AS runner

WORKDIR /app/apps/console
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Non-root. The app is read-only at runtime; Next's cache lives in a writable path only if a
# page opts into ISR, and nothing here needs root.
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs nextjs

# Everything the standalone server needs: server.js, traced node_modules, public/, and the
# static chunks Next deliberately leaves out of `.next/standalone`.
COPY --from=builder --chown=nextjs:nodejs /app/apps/console/.next/standalone ./.next/standalone
COPY --from=builder --chown=nextjs:nodejs /app/apps/console/.next/static ./.next/standalone/.next/static
# Next does not copy all of public/ into standalone; the intel402 pages, brand files and
# machine-readable manifests live there and a rewrite to a missing file is a 404.
COPY --from=builder --chown=nextjs:nodejs /app/apps/console/public ./.next/standalone/public

USER nextjs
EXPOSE 3000

# Same command Railway's start command uses; keep them in sync.
CMD ["node", ".next/standalone/server.js"]
