#!/bin/sh
# Entry point of the single-container image (Dockerfile target `single`):
# Redis, its REST proxy, the relay, the seed loop, the API sidecar and nginx
# in one container, for hosts that run one container per site.
#
# Everything the processes only use to talk to each other is generated here on
# each start, so the image runs with no configuration at all. Set the same
# variable to pin a value. Provider keys (LLM_API_KEY, FINNHUB_API_KEY, ...)
# and SITE_PASSWORD come from the host's environment settings.
set -e

random_hex() {
  node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
}

: "${REDIS_PASSWORD:=$(random_hex)}"
: "${REDIS_TOKEN:=$(random_hex)}"
: "${RELAY_SHARED_SECRET:=$(random_hex)}"
: "${WM_SESSION_SECRET:=$(random_hex)}"
export REDIS_PASSWORD REDIS_TOKEN RELAY_SHARED_SECRET WM_SESSION_SECRET

# Redis and its REST proxy, loopback only.
export WM_DATA_DIR="${WM_DATA_DIR:-/data}"
export REDIS_MAXMEMORY="${REDIS_MAXMEMORY:-256mb}"
if ! mkdir -p "$WM_DATA_DIR" 2>/dev/null || ! [ -w "$WM_DATA_DIR" ]; then
  echo "[single] $WM_DATA_DIR is not writable; keeping Redis data in /tmp (lost on restart)" >&2
  WM_DATA_DIR=/tmp/wm-data
  mkdir -p "$WM_DATA_DIR"
fi
export SRH_TOKEN="$REDIS_TOKEN"
export SRH_CONNECTION_STRING="redis://:${REDIS_PASSWORD}@127.0.0.1:6379"
export UPSTASH_REDIS_REST_URL="http://127.0.0.1:8079"
export UPSTASH_REDIS_REST_TOKEN="$REDIS_TOKEN"
export UPSTASH_ALLOW_INSECURE_HTTP=true

# The relay, loopback only. nginx is the one public listener.
export WS_RELAY_URL="http://127.0.0.1:3004"
export API_BASE_URL="${API_BASE_URL:-http://127.0.0.1:8080}"

# This instance is its own backend: it never forwards to another deployment.
export LOCAL_API_CLOUD_FALLBACK=false
export WORLDMONITOR_SELFHOST_RELAY="${WORLDMONITOR_SELFHOST_RELAY:-off}"

# Seed loop pacing (docker/single/seed-loop.sh).
export SEED_INTERVAL_SECONDS="${SEED_INTERVAL_SECONDS:-1800}"
export SEED_TIMEOUT="${SEED_TIMEOUT:-300}"

export WM_SUPERVISORD_CONF=/etc/supervisor/conf.d/worldmonitor-single.conf
exec /app/entrypoint.sh
