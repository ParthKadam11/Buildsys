#!/usr/bin/env bash
# Enable Buildsys MCP behind nginx once you have a domain.
# Usage: DOMAIN=mcp.buildsys.example.com bash deploy/nginx/enable-buildsys-mcp.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ENABLED=/etc/nginx/sites-enabled
DOMAIN="${DOMAIN:-mcp.buildsys.xyz}"

CONF="$ROOT/buildsys-mcp.conf"
EXAMPLE="$ROOT/buildsys-mcp.conf.example"

if [[ ! -f "$CONF" ]]; then
  sed "s/YOUR_MCP_DOMAIN/${DOMAIN}/g" "$EXAMPLE" > "$CONF"
  echo "Wrote $CONF"
fi

sudo ln -sfn "$CONF" "$ENABLED/buildsys-mcp.conf"
sudo nginx -t
sudo systemctl reload nginx

if ! sudo test -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem"; then
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --redirect
else
  sudo nginx -t && sudo systemctl reload nginx
fi

echo "${DOMAIN} enabled → 127.0.0.1:3031"
echo "  MCP URL: https://${DOMAIN}"
echo "  Cursor:  { \"url\": \"https://${DOMAIN}\" }"
