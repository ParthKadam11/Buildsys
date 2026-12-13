#!/usr/bin/env bash
# Rebuild + restart Buildsys on this VPS.
#
#   FORCE=1 bash scripts/deploy.sh          # pull + rebuild even if up to date
#   SKIP_GIT=1 bash scripts/deploy.sh       # rebuild only (CI already checked out)
#   bash scripts/deploy.sh                  # no-op if already at origin/<branch>
#
# CI exports GH_TOKEN / GH_REPO / GH_SHA / GH_REF_NAME so a private HTTPS
# remote can fetch without an interactive login.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

exec 9>"${ROOT}/.deploy.lock"
if ! flock -w 300 9; then
  echo "Another deploy holds .deploy.lock; giving up."
  exit 1
fi

export PATH="/usr/bin:/bin:/usr/local/bin:${HOME}/.local/bin:${PATH}"

branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" == "HEAD" ]]; then
  branch="main"
fi

if [[ "${SKIP_GIT:-0}" != "1" ]]; then
  echo "==> git (before) $(git rev-parse --short HEAD) on ${branch}"

  if [[ -n "${GH_SHA:-}" && -n "${GH_TOKEN:-}" && -n "${GH_REPO:-}" ]]; then
    AUTH_URL="https://x-access-token:${GH_TOKEN}@github.com/${GH_REPO}.git"
    ref_name="${GH_REF_NAME:-$branch}"
    echo "==> fetch ${ref_name} @ ${GH_SHA}"
    git fetch --depth 1 "$AUTH_URL" "$ref_name"
    git checkout -B "$ref_name" FETCH_HEAD
    git reset --hard "$GH_SHA"
  elif [[ -n "${GH_TOKEN:-}" && -n "${GH_REPO:-}" ]]; then
    AUTH_URL="https://x-access-token:${GH_TOKEN}@github.com/${GH_REPO}.git"
    echo "==> fetch origin/${branch} (token)"
    git fetch --depth 1 "$AUTH_URL" "$branch"
    behind="$(git rev-list --count "HEAD..FETCH_HEAD" 2>/dev/null || echo 1)"
    if [[ "${FORCE:-0}" != "1" && "$behind" == "0" ]]; then
      echo "Already up to date."
      exit 0
    fi
    git checkout -B "$branch" FETCH_HEAD
    git reset --hard FETCH_HEAD
  else
    echo "==> fetch origin/${branch}"
    git fetch origin "$branch"
    behind="$(git rev-list --count "HEAD..origin/${branch}" 2>/dev/null || echo 1)"
    if [[ "${FORCE:-0}" != "1" && "$behind" == "0" ]]; then
      echo "Already up to date (origin/${branch})."
      exit 0
    fi
    git pull --ff-only origin "$branch"
  fi

  echo "==> git (after)  $(git rev-parse --short HEAD)"
else
  echo "==> SKIP_GIT=1 at $(git rev-parse --short HEAD)"
fi

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
APP_PORT="${APP_PORT:-3030}"
MCP_PORT="${MCP_PORT:-3031}"
export APP_PORT MCP_PORT

echo "==> docker compose up --build (web + mcp)"
docker compose up -d --build --remove-orphans

wait_http() {
  local url="$1"
  local name="$2"
  local i
  for i in $(seq 1 45); do
    if curl -fsS -m 3 -o /dev/null "$url"; then
      echo "ok $name"
      return 0
    fi
    sleep 2
  done
  echo "FAIL $name after ~90s ($url)" >&2
  docker compose ps >&2 || true
  docker compose logs --tail=60 >&2 || true
  return 1
}

echo "==> health"
wait_http "http://127.0.0.1:${APP_PORT}/api/health" "buildsys"
wait_http "http://127.0.0.1:${MCP_PORT}/health" "buildsys-mcp"

echo "deploy ok $(git rev-parse --short HEAD)"
