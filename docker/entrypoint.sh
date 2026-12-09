#!/bin/sh
set -e

# Docker secrets → env var bridge
# Reads /run/secrets/KEYNAME files and exports as env vars.
# Secrets take priority over env vars set via docker-compose environment block.
if [ -d /run/secrets ]; then
  for secret_file in /run/secrets/*; do
    [ -f "$secret_file" ] || continue
    key=$(basename "$secret_file")
    value=$(cat "$secret_file" | tr -d '\n')
    export "$key"="$value"
  done
fi

node /app/validate-session-secret.mjs

# This image is always the public Docker ingress, with or without Compose.
# The sidecar's default (desktop) mode serves /api/local-* management to any
# caller nginx forwards with the internal token, so the mode is not optional.
export LOCAL_API_MODE=docker
export LOCAL_API_PORT="${LOCAL_API_PORT:-46123}"
if [ -z "${LOCAL_API_TOKEN:-}" ]; then
  LOCAL_API_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
  export LOCAL_API_TOKEN
fi

# Self-host plan. An image built with VITE_SELFHOST_PLAN serves every visitor
# as that plan, and the sidecar serves the instance's own requests as its
# operator. The operator key is made here on each start and never leaves the
# container. SELFHOST_PLAN="" at run time turns the server half off.
if [ -n "${SELFHOST_PLAN:-}" ]; then
  if [ -z "${SELFHOST_OPERATOR_KEY:-}" ]; then
    SELFHOST_OPERATOR_KEY="wm_$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
  fi
  export SELFHOST_OPERATOR_KEY
  export WORLDMONITOR_VALID_KEYS="${WORLDMONITOR_VALID_KEYS:+$WORLDMONITOR_VALID_KEYS,}$SELFHOST_OPERATOR_KEY"
else
  unset SELFHOST_OPERATOR_KEY
fi

node /app/render-nginx-realip.mjs
# Optional SITE_PASSWORD sign-in in front of the pages.
node /app/render-nginx-gate.mjs
envsubst '$LOCAL_API_PORT $LOCAL_API_TOKEN' < /etc/nginx/nginx.conf.template > /tmp/nginx.conf
exec /usr/bin/supervisord -c "${WM_SUPERVISORD_CONF:-/etc/supervisor/conf.d/worldmonitor.conf}"
