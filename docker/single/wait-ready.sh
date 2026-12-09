#!/bin/sh
# Waits until a container of the single-container image is ready: its health
# endpoint answers, supervisord reports each of its six programs up, and the
# seed loop has reached Redis through the REST proxy. The health endpoint alone
# answers about a second before the rest, so it is not enough to wait on.
#
# Runs on the Docker host. The image workflow uses it before it checks the site.
#
# Usage: docker/single/wait-ready.sh <container> [base-url] [timeout-seconds]
set -u

container="${1:?usage: wait-ready.sh <container> [base-url] [timeout-seconds]}"
base="${2:-http://127.0.0.1:8080}"
deadline="${3:-180}"

waited=0
while :; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" != true ]; then
    echo "$container is not running" >&2
    exit 1
  fi

  missing=""
  if ! curl -fs -o /dev/null --max-time 5 "$base/api/sidecar-health"; then
    missing="answer from $base/api/sidecar-health"
  else
    log="$(docker logs "$container" 2>&1)"
    for line in \
      'success: redis entered RUNNING state' \
      'success: redis-rest entered RUNNING state' \
      'success: ais-relay entered RUNNING state' \
      'success: worldmonitor-api entered RUNNING state' \
      'success: nginx entered RUNNING state' \
      'success: seeders entered RUNNING state' \
      '[seeders] pass started'
    do
      if ! printf '%s\n' "$log" | grep -qF "$line"; then
        missing="log line \"$line\""
        break
      fi
    done
  fi

  [ -z "$missing" ] && exit 0
  [ "$waited" -ge "$deadline" ] && break
  sleep 2
  waited=$((waited + 2))
done

echo "$container is not ready after ${deadline}s: no $missing" >&2
exit 1
