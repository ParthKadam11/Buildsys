# Deploying Buildsys

Buildsys is a Next.js server with no database and no required
environment variables. Workspaces live in each browser's local storage.
The only server-side user data is the optional wishlist: email addresses
are appended to `data/wishlist.jsonl`, or to the path set by
`WISHLIST_FILE`. One Node process serves the canvas and
`POST /api/simulate`. This guide covers Docker Compose (recommended on a
VPS that already hosts other apps) and a bare-metal systemd alternative,
with measured resource usage.

## Resource usage (measured)

Measured on the development machine used for this guide (container and
cold local build); treat as sizing guidance, not guarantees.

| Phase | Memory | CPU / time |
|---|---|---|
| Image size | 216 MiB on disk (`buildsys:latest`) | - |
| Build (cold, `pnpm build`) | ~1.3 GB peak RAM, ~31 s wall | 1 core mostly; give the builder 2 GB RAM or swap |
| Runtime idle | ~122 MiB | ~0% CPU |
| Runtime under batch simulations | ~130 MiB (flat across runs, no growth observed) | ~39k offered requests/s through a saturated 2-node design on one core; typical UI runs (up to 5,000 rps x 30 s) finish in ~1-4 s wall |

Sizing guidance for a shared VPS:

- **Runtime is tiny.** Idle footprint is ~130 MB; the bundled compose
  caps (2 GB / 2 CPUs) are headroom for concurrent heavy batch
  simulations, not requirements. `POST /api/simulate` is CPU-bound and
  synchronous per request, so budget roughly one core per concurrent
  large simulation. Set your reverse proxy's timeout for `/api/simulate`
  to at least 120 s so maximum-size runs are not cut off.
- **Build is the hungry step** (~1.3 GB peak). On a 1 GB VPS, build
  elsewhere (CI or your workstation) and pull/run the image, or add
  swap for the build. The pnpm store cache mount in the Dockerfile
  makes rebuilds on the same host much faster after the first.
- Disk: ~216 MB image plus a small writable layer; log rotation is set
  in compose (10 MB x 3).

## Option A: Docker Compose (recommended)

Prerequisites: Docker Engine + Compose plugin on the VPS.

```bash
git clone https://github.com/ParthKadam11/Archflow.git buildsys
cd buildsys
APP_PORT=3100 docker compose up -d --build
curl http://127.0.0.1:3100/api/health
```

The app binds to **loopback only** (`127.0.0.1:${APP_PORT:-3000}`), so it
never collides with your other apps' ports or proxies. Front it with the
proxy you already run. Caddy example (add a site block):

```caddy
buildsys.example.com {
    reverse_proxy 127.0.0.1:3100
}
```

nginx example:

```nginx
server {
    listen 443 ssl;
    server_name buildsys.example.com;
    # ssl_certificate / ssl_certificate_key per your issuer
    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

Operations:

```bash
docker compose logs -f          # logs (rotation configured)
docker compose ps               # health status (/api/health probe built in)
docker compose pull             # if you publish the image to a registry
bash scripts/deploy.sh          # pull + rebuild (no-op if already current)
FORCE=1 bash scripts/deploy.sh  # force rebuild
```

The image runs as the unprivileged `nextjs` user. User designs live in
browsers. Compose mounts `./data` at `/app/data`; back up that directory
if you collect wishlist signups, and make sure the container user can
write to it.

## Auto-deploy on push (GitHub Actions)

Pushing to `main` runs `.github/workflows/deploy.yml`:
SSH into this VPS → `git reset` to the commit → `scripts/deploy.sh`
rebuilds `buildsys` + `buildsys-mcp` → smoke-checks
`https://buildsys.xyz/api/health`.

One-time repo secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `VPS_HOST` | `<vps-ip>` |
| `VPS_USER` | `deployer` |
| `VPS_SSH_KEY` | Full private key for `~/.ssh/github_actions_deploy` on the VPS (its pubkey must be in `authorized_keys`) |
| `VPS_DEPLOY_PATH` | optional; defaults to `/home/deployer/apps/Archflow` |
| `VPS_SSH_KNOWN_HOSTS` | optional but recommended; pin `ssh-keyscan -t ed25519 <vps-ip>` |

From a machine with `gh` auth (and the VPS private key available):

```bash
gh secret set VPS_HOST --body '<vps-ip>' -R ParthKadam11/Archflow
gh secret set VPS_USER --body 'deployer' -R ParthKadam11/Archflow
gh secret set VPS_SSH_KEY < ~/.ssh/github_actions_deploy -R ParthKadam11/Archflow
gh secret set VPS_SSH_KNOWN_HOSTS --body "$(ssh-keyscan -t ed25519 <vps-ip>)" -R ParthKadam11/Archflow
```

Manual re-run: Actions → Deploy → Run workflow.

### Optional: SSH deploy key for manual / cron pulls

If the repo is private, HTTPS `git fetch` on the VPS needs a token.
Actions already passes `GITHUB_TOKEN`. For bare `bash scripts/deploy.sh`
(or a cron like portfolio) with a private repo, add this **read-only deploy key** under
Repo → Settings → Deploy keys, then point origin at the host alias:

```text
<contents of the VPS deploy key's .pub file>
```

```bash
git remote set-url origin git@github.com-archflow:ParthKadam11/Archflow.git
```

(`~/.ssh/config` already has a `github.com-archflow` host using
`~/.ssh/archflow_deploy`.)

## Staging (pre-launch testing)

Production is open: the pre-launch gate (`BUILDSYS_PRELAUNCH=1`, and
`MCP_PRELAUNCH=1` with a bearer token for MCP) was removed from
`docker-compose.yml` at launch. The code paths remain and only apply when
those variables are set. Staging is a separate stack without that gate,
open to anyone with the link (no login), for testers. It shares nothing with production:
own checkout folder, compose project (`buildsys-staging`), container,
image and port (`3040`). Production auto-deploys only from `main`, so
pushing a `staging` branch never touches it.

One-time setup on the VPS (add a DNS A record for `beta.buildsys.xyz`
pointing at the VPS first):

```bash
git clone https://github.com/ParthKadam11/Archflow.git /home/deployer/apps/Archflow-staging
cd /home/deployer/apps/Archflow-staging
bash scripts/deploy-staging.sh
DOMAIN=beta.buildsys.xyz bash deploy/nginx/enable-buildsys-staging.sh
```

Updating it: push work to the `staging` branch, which runs
`.github/workflows/deploy-staging.yml`. To update manually, run
`bash scripts/deploy-staging.sh` in the staging folder. Testers open
`https://beta.buildsys.xyz/workspace` directly. Anyone with the link can
use it, so do not put anything sensitive on it. The site sends
`X-Robots-Tag: noindex`, which asks search engines to skip it, but that
is not access control. Building needs about 1.3 GB of RAM, so build it when
production is quiet on a small VPS. Tear down with
`docker compose -f docker-compose.staging.yml down`.

## Option B: Bare metal with systemd

Prerequisites: Node.js 22+, pnpm 12 (`corepack enable`).

```bash
git clone https://github.com/ParthKadam11/Archflow.git /srv/buildsys
cd /srv/buildsys
pnpm install --frozen-lockfile
pnpm build
```

Unit file (`/etc/systemd/system/buildsys.service`): note the server is
started via `pnpm exec next start` - passing `-p` through
`pnpm start -- -p ...` forwards a literal `--` that Next rejects.

```ini
[Unit]
Description=Buildsys
After=network.target

[Service]
WorkingDirectory=/srv/buildsys
ExecStart=/usr/local/bin/pnpm exec next start -p 3000 -H 127.0.0.1
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Then `systemctl daemon-reload && systemctl enable --now buildsys` and
front port 3000 with your existing proxy as above (loopback bind +
proxy timeout 120 s for `/api/simulate`).

## MCP server

Two transports (same tools — see `MCP.md`):

1. **stdio (local):** `pnpm mcp` — each MCP client spawns it on its machine.
2. **Streamable HTTP (VPS):** `buildsys-mcp` in `docker-compose.yml`, loopback
   `127.0.0.1:${MCP_PORT:-3031}`. Front with nginx when you have a domain:
   `DOMAIN=mcp.example.com bash deploy/nginx/enable-buildsys-mcp.sh`.

```bash
# with the web app
APP_PORT=3030 MCP_PORT=3031 docker compose up -d --build
curl http://127.0.0.1:3031/health

# MCP only
docker compose up -d --build buildsys-mcp
```

Remote clients (Cursor / Claude connector) use `"url": "https://mcp.your-domain"`.

## Troubleshooting

- **Port already in use:** change `APP_PORT` in compose (or `-p` in the
  systemd unit) - nothing in the app hardcodes 3000.
- **Build OOM-killed:** the build peaks around 1.3 GB. Build off-box and
  ship the image, add swap, or raise the builder's memory.
- **Simulation requests time out at the proxy:** raise the proxy read
  timeout for this site to 120 s or more (see snippets above); a single
  maximum-size run is bounded by the engine's offered-request safety
  cap but multi-tier designs take longer per request.
- **Canvas loads but simulations fail:** check `docker compose logs` -
  the app and `/api/simulate` are the same process, so a healthy page
  with failing API calls usually means the proxy timeout or a stopped
  container (`docker compose ps` shows the health probe result).
