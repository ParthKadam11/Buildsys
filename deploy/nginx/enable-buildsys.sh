#!/usr/bin/env bash
# Enable Buildsys behind nginx once you have a domain.
# Usage: DOMAIN=buildsys.example.com bash deploy/nginx/enable-buildsys.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ENABLED=/etc/nginx/sites-enabled
DOMAIN="${DOMAIN:-}"

if [[ -z "$DOMAIN" ]]; then
  echo "Set DOMAIN first, e.g.:" >&2
  echo "  DOMAIN=buildsys.example.com bash deploy/nginx/enable-buildsys.sh" >&2
  exit 1
fi

CONF="$ROOT/buildsys.conf"
EXAMPLE="$ROOT/buildsys.conf.example"

if [[ ! -f "$CONF" ]]; then
  sed "s/YOUR_DOMAIN/${DOMAIN}/g" "$EXAMPLE" > "$CONF"
  echo "Wrote $CONF"
fi

sudo ln -sfn "$CONF" "$ENABLED/buildsys.conf"
sudo nginx -t
sudo systemctl reload nginx

if ! sudo test -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem"; then
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --redirect
else
  sudo nginx -t && sudo systemctl reload nginx
fi

echo "${DOMAIN} enabled → 127.0.0.1:3030"
echo "  site: https://${DOMAIN}"
