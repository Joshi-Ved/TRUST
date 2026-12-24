#!/usr/bin/env bash
# Runs on the server: bash deploy.sh <image@sha256:...>
#
# Replaces the running container and waits until the new one answers. If it does not, the previous image is started
# again and the script fails. The data is in the volume "trust-data", which neither step touches.
#
# The server needs Docker, access to the image registry, and /etc/trust/app.env with the settings from
# frontend/.env.example. One container only: orders are files, and two copies would overwrite each other's.
set -euo pipefail

IMAGE=${1:?usage: deploy.sh <image>}
NAME=trust-app
ENV_FILE=${ENV_FILE:-/etc/trust/app.env}
PORT=${PORT:-3000}

start() {
  docker rm --force "$NAME" >/dev/null 2>&1 || true
  docker run --detach --name "$NAME" --restart unless-stopped --env-file "$ENV_FILE" \
    --publish "127.0.0.1:$PORT:3000" --volume trust-data:/data \
    --read-only --tmpfs /tmp --tmpfs /app/.next/cache:uid=1000 --cap-drop ALL --security-opt no-new-privileges \
    "$1" >/dev/null
}

healthy() {
  for _ in $(seq 30); do
    curl --fail --silent --max-time 3 "http://127.0.0.1:$PORT/api/auth/session" >/dev/null && return 0
    sleep 2
  done
  return 1
}

[ -r "$ENV_FILE" ] || { echo "Missing $ENV_FILE" >&2; exit 1; }
docker pull "$IMAGE"
previous=$(docker inspect --format '{{.Config.Image}}' "$NAME" 2>/dev/null || true)

if start "$IMAGE" && healthy; then
  echo "Running $IMAGE"
  exit 0
fi

echo "The new version did not become healthy. Its last lines:" >&2
docker logs --tail 50 "$NAME" >&2 || true
if [ -n "$previous" ]; then
  echo "Going back to $previous" >&2
  start "$previous" && healthy || echo "The previous version is not healthy either." >&2
fi
exit 1
