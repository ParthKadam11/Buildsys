#!/usr/bin/env bash
# Rebuild Buildsys staging (beta) from the staging branch, in its own checkout.
# Never touches the production folder, container or ports.
#
#   bash scripts/deploy-staging.sh                    # fetch + rebuild "staging"
#   SKIP_GIT=1 bash scripts/deploy-staging.sh         # rebuild only (CI already checked out)
#   STAGING_BRANCH=my-branch bash scripts/deploy-staging.sh
#
# The GitHub workflow (.github/workflows/deploy-staging.yml) does the git
# fetch itself with the workflow token, then runs this with SKIP_GIT=1.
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
STAGING_MCP_PORT="${STAGING_MCP_PORT:-3041}"
export STAGING_PORT STAGING_MCP_PORT

if [[ "${SKIP_GIT:-0}" != "1" ]]; then
  echo "==> fetch origin/${BRANCH}"
  git fetch origin "$BRANCH"
  git checkout -B "$BRANCH" "origin/${BRANCH}"
  git reset --hard "origin/${BRANCH}"
fi
echo "==> staging at $(git rev-parse --short HEAD)"

docker compose -f docker-compose.staging.yml up -d --build

for _ in $(seq 1 45); do
  if curl -fsS -m 3 -o /dev/null "http://127.0.0.1:${STAGING_PORT}/api/health" \
    && curl -fsS -m 3 -o /dev/null "http://127.0.0.1:${STAGING_MCP_PORT}/health"; then
    echo "staging ok $(git rev-parse --short HEAD) web 127.0.0.1:${STAGING_PORT} mcp 127.0.0.1:${STAGING_MCP_PORT}"
    exit 0
  fi
  sleep 2
done
echo "staging health check failed" >&2
docker compose -f docker-compose.staging.yml logs --tail=60 >&2 || true
exit 1
