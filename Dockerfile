# =============================================================================
# World Monitor — Docker Image
# =============================================================================
# Multi-stage build:
#   builder       — installs deps, compiles TS handlers, builds Vite frontend
#   runtime-deps  — installs only packages needed by unbundled raw JS handlers
#   final         — nginx (static) + node (API) under supervisord
#   single-deps   — packages of the relay, the seeders and the Redis REST proxy
#   single        — everything in one container: `final` plus Redis, its REST
#                   proxy, the relay and a seed loop (docker/single/)
#
# A plain `docker build .` produces `single`, the image for hosts that run one
# container per site. docker-compose.yml builds `final` and runs the other
# services as containers of their own.
# =============================================================================

# Plan every visitor of this build is served as (src/services/selfhost-plan.ts).
# A key of convex/config/productCatalog.ts; empty builds the stock free tier.
ARG VITE_SELFHOST_PLAN=pro_business_annual

# ── Stage 1: Builder ─────────────────────────────────────────────────────────
# Runs on the build host's own architecture: everything it hands to later stages
# (dist/, api/, data/, the sidecar) is plain JS and HTML, and npm ci, tsc and
# vite crash or crawl under QEMU when a multi-platform build targets arm64.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS builder

WORKDIR /app
ENV npm_config_install_links=true

# Install root dependencies (layer-cached until package.json changes)
COPY package.json package-lock.json ./
COPY vendor/braces/ ./vendor/braces/
COPY scripts/vendor/deepmerge/ ./scripts/vendor/deepmerge/
COPY vendor/stream-json/ ./vendor/stream-json/
COPY vendor/vercel-og/ ./vendor/vercel-og/
RUN npm ci --ignore-scripts

# Install pro-test's own lockfile before the full source copy, so an app change
# reuses this layer instead of reinstalling it. Its install key hashes every
# file under vendor/ and every npm_config_* setting, so this copies all of
# vendor/ and runs under npm exec, which sets the same npm_config_* values as
# the `npm run build:pro` below. That step then logs "reusing node_modules
# installed from the same inputs" instead of running npm ci again.
COPY vendor/ ./vendor/
COPY scripts/install-nested-deps.mjs ./scripts/install-nested-deps.mjs
COPY pro-test/package.json pro-test/package-lock.json pro-test/.npmrc ./pro-test/
RUN npm exec -c 'node scripts/install-nested-deps.mjs pro-test'

# Copy full source
COPY . .

# The crawlable-corpus step runs the source-attribution drift gate against
# scripts/, server/, api/, and src/. generate-inventory-facts and
# build-handlers write untracked .js into those same roots, so the gate must
# run on the pristine checkout first (#7435). tsc + vite stay later: they
# need the generated inventory assets and compiled handlers.
RUN npm run build:crawlable-corpus && npm run build:sitemap

# Generated inventory modules are intentionally untracked. Recreate them in
# the clean image context before handlers import or bundle them.
RUN node scripts/generate-inventory-facts.mjs

# Compile TypeScript API handlers → self-contained ESM bundles
# Output is api/**/*.js alongside the source .ts files
RUN node docker/build-handlers.mjs

# public/pro/ is a build product, not committed bytes (#6898), so this image has
# to build it. Skipping it does NOT 404: this image installs docker/nginx.conf,
# whose `location /` ends in `try_files $uri $uri/ /dashboard.html`,
# so /pro would quietly serve the dashboard SPA shell with a 200 — wrong content
# under a real URL, which is worse than a missing page. (docker/Dockerfile is the
# one with an explicit `location ^~ /pro` block, in nginx.conf.template.)
# build:pro installs pro-test's own lockfile.
# Self-hosting switches (#11477), read by Vite as VITE_* env during the build.
# Declared here so changing one does not invalidate the npm ci layer, and
# before build:pro because VITE_ANALYTICS_ENABLED also strips the Umami tag
# from the /pro pages. See SELF_HOSTING.md "Privacy switches".
# This image is never the hosted site, where alone the Umami tracker runs, so
# it does not load the tracker, and it serves its own copy of the boundary
# overrides: loading the dashboard then asks nothing of the hosted site.
ARG VITE_ANALYTICS_ENABLED=false
ARG VITE_LIVE_MEDIA_PANELS_ENABLED=true
ARG VITE_COUNTRY_OVERRIDES_URL=/data/country-boundary-overrides.geojson
ARG VITE_PMTILES_URL
ARG VITE_SELFHOST_PLAN
RUN npm run build:pro

# Build the Vite frontend (outputs to dist/)
# Skip blog build — blog-site has its own deps not installed here
RUN npx tsc && npx vite build
# Assert the /pro pages survived the public/ -> dist/ copy (#6898). build:pro
# succeeding proves public/pro/ exists; it does NOT prove Vite copied it, and
# docker/nginx.conf's SPA fallback would serve the dashboard shell at 200 for a
# missing /pro rather than failing visibly.
RUN test -s dist/pro/index.html && test -s dist/pro/welcome.html
# docker/nginx.conf's error_page points 5xx at /500.html; if the copy ever
# breaks, nginx silently falls back to its stock error page.
RUN test -s dist/500.html

# ── Stage 2: Runtime dependencies ───────────────────────────────────────────
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS runtime-deps

WORKDIR /app

# Keep the runtime dependency set deliberately smaller than the app's full
# production graph. The raw api/*.js handlers are not bundled by
# docker/build-handlers.mjs, so they still need these package imports at
# runtime, but the frontend/server-only production deps do not belong in the
# final image.
COPY docker/runtime-package.json ./package.json
COPY docker/runtime-package-lock.json ./package-lock.json
RUN npm ci --omit=dev --omit=optional --ignore-scripts

# ── Stage 3: Runtime ─────────────────────────────────────────────────────────
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS final

# nginx + supervisord, the non-root user, and the writable dirs it needs.
# /app is created here, owned by appuser, and every COPY into it below sets
# the owner with --chown. A trailing `chown -R /app` would instead rewrite the
# whole tree (node_modules included) into a new layer on every build.
RUN apk add --no-cache nginx supervisor gettext && \
    addgroup -S appgroup && adduser -S appuser -G appgroup && \
    mkdir -p /app /tmp/nginx-client-body /tmp/nginx-proxy /tmp/nginx-fastcgi \
             /tmp/nginx-uwsgi /tmp/nginx-scgi /var/log/supervisor && \
    chown -R appuser:appgroup /app /tmp/nginx-client-body /tmp/nginx-proxy \
             /tmp/nginx-fastcgi /tmp/nginx-uwsgi /tmp/nginx-scgi /var/log/supervisor \
             /var/lib/nginx /var/log/nginx

WORKDIR /app
ENV LOCAL_API_RESOURCE_DIR=/app
# The entrypoint gives the sidecar an operator key when the build has a plan.
ARG VITE_SELFHOST_PLAN
ENV SELFHOST_PLAN=$VITE_SELFHOST_PLAN

# The COPYs below run from least to most often changed, so a source edit
# rebuilds only the last few layers.

# Minimal runtime node_modules — required by raw .js handlers that aren't
# bundled by build-handlers.mjs. Without this the Node sidecar dispatches
# those routes, fails to resolve package imports like @upstash/ratelimit,
# and returns 502 "missing dependency".
COPY --from=runtime-deps --chown=appuser:appgroup /app/node_modules ./node_modules

# Nginx + supervisord configs
COPY docker/nginx.conf /etc/nginx/nginx.conf.template
COPY docker/supervisord.conf /etc/supervisor/conf.d/worldmonitor.conf
COPY --chown=appuser:appgroup --chmod=755 docker/entrypoint.sh /app/entrypoint.sh
COPY --chown=appuser:appgroup docker/render-nginx-realip.mjs /app/render-nginx-realip.mjs
COPY --chown=appuser:appgroup docker/render-nginx-gate.mjs /app/render-nginx-gate.mjs
COPY --chown=appuser:appgroup docker/validate-session-secret.mjs /app/validate-session-secret.mjs

# API server
COPY --from=builder --chown=appuser:appgroup /app/src-tauri/sidecar/local-api-server.mjs ./local-api-server.mjs
COPY --from=builder --chown=appuser:appgroup /app/src-tauri/sidecar/package.json ./package.json
COPY --from=builder --chown=appuser:appgroup /app/shared/llm-health-providers.js ./shared/llm-health-providers.js
COPY --from=builder --chown=appuser:appgroup /app/shared/desktop-key-access.js ./shared/desktop-key-access.js
COPY --from=builder --chown=appuser:appgroup /app/shared/selfhost-relay-paths.js ./shared/selfhost-relay-paths.js
COPY --from=builder --chown=appuser:appgroup /app/shared/ema-issuer.js ./shared/ema-issuer.js

# Static data files used by handlers at runtime
COPY --from=builder --chown=appuser:appgroup /app/data ./data

# API handler modules (JS originals + compiled TS bundles)
COPY --from=builder --chown=appuser:appgroup /app/api ./api

# Built frontend static files
COPY --from=builder /app/dist /usr/share/nginx/html

USER appuser

EXPOSE 8080

# Healthcheck via nginx. Use 127.0.0.1 (not localhost - that resolves to ::1
# first, where nginx does not listen). Probe /api/sidecar-health, a dedicated
# auth-exempt liveness route in the sidecar (local-api-server.mjs): reaching it
# through nginx's /api/ proxy verifies BOTH nginx and the node sidecar are up,
# unlike a static "/" probe which only proves nginx is serving. Keep this off
# /api/health so the public compact data-health contract still reaches api/health.js.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/sidecar-health >/dev/null 2>&1 || exit 1

CMD ["/app/entrypoint.sh"]

# ── Stage 4: Packages of the single-container extras ────────────────────────
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS single-deps

ENV npm_config_install_links=true

# The relay and the seeders share scripts/package.json (as in Dockerfile.relay).
WORKDIR /opt/wm
COPY scripts/package.json scripts/package-lock.json ./scripts/
COPY scripts/vendor/deepmerge/ ./scripts/vendor/deepmerge/
RUN npm ci --prefix scripts --omit=dev --omit=optional --ignore-scripts

# The Redis REST proxy (as in docker/Dockerfile.redis-rest).
WORKDIR /opt/redis-rest
COPY docker/redis-rest/package.json docker/redis-rest/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

# ── Stage 5: Single container ───────────────────────────────────────────────
# `final` plus the services docker-compose.yml runs beside it. Runs as uid 1000
# (`node`), the user some single-container hosts force on every image.
FROM final AS single

USER root
# curl: the relay and the seeders shell out to it (Dockerfile.relay installs it
# for the same reason).
RUN apk add --no-cache redis curl && \
    mkdir -p /data /opt/wm /opt/redis-rest && \
    chown -R node:node /data /tmp/nginx-client-body /tmp/nginx-proxy /tmp/nginx-fastcgi \
             /tmp/nginx-uwsgi /tmp/nginx-scgi /var/log/supervisor /var/lib/nginx /var/log/nginx

COPY docker/single/supervisord.conf /etc/supervisor/conf.d/worldmonitor-single.conf
COPY --chmod=755 docker/single/entrypoint.sh /app/entrypoint-single.sh

# Redis REST proxy
COPY --from=single-deps /opt/redis-rest/node_modules /opt/redis-rest/node_modules
COPY docker/redis-rest/package.json docker/redis-rest-proxy.mjs /opt/redis-rest/

# The relay and the seeders run from a source tree laid out like a checkout,
# which is where upstream runs the seeders (scripts/run-seeders.sh on the host).
COPY --from=single-deps /opt/wm/scripts/node_modules /opt/wm/scripts/node_modules
COPY --from=builder /app/package.json /opt/wm/package.json
COPY --from=builder /app/shared /opt/wm/shared
COPY --from=builder /app/data /opt/wm/data
COPY --from=builder /app/server /opt/wm/server
COPY --from=builder /app/api /opt/wm/api
COPY --from=builder /app/src /opt/wm/src
# Owned by the runtime user: seed-military-bases.mjs caches a download in scripts/data/.
COPY --from=builder --chown=node:node /app/scripts /opt/wm/scripts
COPY docker/single/seed-loop.sh /opt/wm/docker/single/seed-loop.sh

USER node

# Redis keeps its data in /data. Mount a volume there to keep seeded data across
# restarts. (No VOLUME instruction: some hosts refuse images that declare one.)

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/sidecar-health >/dev/null 2>&1 || exit 1

CMD ["/app/entrypoint-single.sh"]
