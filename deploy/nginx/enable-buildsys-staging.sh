#!/usr/bin/env bash
# Put Buildsys staging behind nginx with HTTPS (no login).
# Needs a DNS A record for DOMAIN pointing at this VPS first.
#
# Usage:
#   DOMAIN=beta.buildsys.xyz bash deploy/nginx/enable-buildsys-staging.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ENABLED=/etc/nginx/sites-enabled
DOMAIN="${DOMAIN:-beta.buildsys.xyz}"

CONF="$ROOT/buildsys-staging.conf"
EXAMPLE="$ROOT/buildsys-staging.conf.example"

if [[ ! -f "$CONF" ]]; then
  sed "s/YOUR_DOMAIN/${DOMAIN}/g" "$EXAMPLE" > "$CONF"
  echo "Wrote $CONF"
fi

sudo ln -sfn "$CONF" "$ENABLED/buildsys-staging.conf"
sudo nginx -t
sudo systemctl reload nginx

if ! sudo test -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem"; then
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --redirect
fi
sudo nginx -t && sudo systemctl reload nginx

echo "${DOMAIN} enabled → 127.0.0.1:3040"
echo "  site: https://${DOMAIN}/workspace"
