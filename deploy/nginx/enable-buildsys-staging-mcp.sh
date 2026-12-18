#!/usr/bin/env bash
# Put the beta MCP server behind nginx with HTTPS (no login).
# Needs a DNS A record for DOMAIN pointing at this VPS first.
#
# Usage:
#   DOMAIN=betamcp.buildsys.xyz bash deploy/nginx/enable-buildsys-staging-mcp.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ENABLED=/etc/nginx/sites-enabled
DOMAIN="${DOMAIN:-betamcp.buildsys.xyz}"

CONF="$ROOT/buildsys-staging-mcp.conf"
EXAMPLE="$ROOT/buildsys-staging-mcp.conf.example"

if [[ ! -f "$CONF" ]]; then
  sed "s/YOUR_DOMAIN/${DOMAIN}/g" "$EXAMPLE" > "$CONF"
  echo "Wrote $CONF"
fi

sudo ln -sfn "$CONF" "$ENABLED/buildsys-staging-mcp.conf"
sudo nginx -t
sudo systemctl reload nginx

if ! sudo test -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem"; then
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --redirect
fi
sudo nginx -t && sudo systemctl reload nginx

echo "${DOMAIN} enabled → 127.0.0.1:3041"
echo "  MCP URL: https://${DOMAIN}"
