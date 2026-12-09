#!/bin/sh
# Seed loop of the single-container image. The compose install runs
# scripts/run-seeders.sh from the host's cron; one container has no host, so
# the same script runs here on a timer.
#
# SEED_INTERVAL_SECONDS   pause between passes (default 1800; 0 = one pass)
# SEED_TIMEOUT            per-seeder cap, read by run-seeders.sh
set -u

INTERVAL="${SEED_INTERVAL_SECONDS:-1800}"

# Wait for the Redis REST proxy, so the first pass does not fail every seeder.
tries=0
until wget -qO- --header "Authorization: Bearer ${UPSTASH_REDIS_REST_TOKEN:-}" \
    "${UPSTASH_REDIS_REST_URL:-http://127.0.0.1:8079}/ping" >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -ge 60 ]; then
    echo "[seeders] Redis REST proxy did not answer after 2 minutes; exiting so supervisord restarts the loop" >&2
    exit 1
  fi
  sleep 2
done

while :; do
  echo "[seeders] pass started $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  sh /opt/wm/scripts/run-seeders.sh || echo "[seeders] pass ended with an error" >&2
  echo "[seeders] pass finished $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  case "$INTERVAL" in
    ''|0|*[!0-9]*) echo "[seeders] SEED_INTERVAL_SECONDS=$INTERVAL: no further passes"; exec sleep 2147483647 ;;
  esac
  sleep "$INTERVAL"
done
