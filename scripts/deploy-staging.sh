#!/usr/bin/env bash
# Rebuild Buildsys staging from a branch, in its own checkout.
# Never touches the production folder, container or ports.
#
#   bash scripts/deploy-staging.sh                    # branch "staging"
#   STAGING_BRANCH=my-branch bash scripts/deploy-staging.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "$ROOT" == "${PROD_PATH:-/home/deployer/apps/Archflow}" ]]; then
  echo "Refusing to run in the production checkout ($ROOT)." >&2
  exit 1
fi

export PATH="/usr/bin:/bin:/usr/local/bin:${HOME}/.local/bin:${PATH}"
BRANCH="${STAGING_BRANCH:-staging}"
STAGING_PORT="${STAGING_PORT:-3040}"
export STAGING_PORT

echo "==> fetch origin/${BRANCH}"
git fetch origin "$BRANCH"
git checkout -B "$BRANCH" "origin/${BRANCH}"
git reset --hard "origin/${BRANCH}"
echo "==> at $(git rev-parse --short HEAD)"

docker compose -f docker-compose.staging.yml up -d --build

for _ in $(seq 1 45); do
  if curl -fsS -m 3 -o /dev/null "http://127.0.0.1:${STAGING_PORT}/api/health"; then
    echo "staging ok $(git rev-parse --short HEAD) on 127.0.0.1:${STAGING_PORT}"
    exit 0
  fi
  sleep 2
done
echo "staging health check failed" >&2
docker compose -f docker-compose.staging.yml logs --tail=60 >&2 || true
exit 1
