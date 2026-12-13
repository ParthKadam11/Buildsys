# Deploying Archflow

Archflow is a stateless Next.js server: no database, no required
environment variables, no server-side user data (workspaces live in each
browser's local storage). One Node process serves the canvas and
`POST /api/simulate`. This guide covers Docker Compose (recommended on a
VPS that already hosts other apps) and a bare-metal systemd alternative,
with measured resource usage.

## Resource usage (measured)

Measured on the development machine used for this guide (container and
cold local build); treat as sizing guidance, not guarantees.

| Phase | Memory | CPU / time |
|---|---|---|
| Image size | 216 MiB on disk (`archflow:latest`) | - |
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
git clone <your-repo-url> archflow
cd archflow
APP_PORT=3100 docker compose up -d --build
curl http://127.0.0.1:3100/api/health
```

The app binds to **loopback only** (`127.0.0.1:${APP_PORT:-3000}`), so it
never collides with your other apps' ports or proxies. Front it with the
proxy you already run. Caddy example (add a site block):

```caddy
archflow.example.com {
    reverse_proxy 127.0.0.1:3100
}
```

nginx example:

```nginx
server {
    listen 443 ssl;
    server_name archflow.example.com;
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
git pull && docker compose up -d --build   # update in place
```

The image runs as the unprivileged `nextjs` user. There is no database
or volume to back up: user designs live in browsers; server state is
only the build itself.

## Option B: Bare metal with systemd

Prerequisites: Node.js 22+, pnpm 12 (`corepack enable`).

```bash
git clone <your-repo-url> /srv/archflow
cd /srv/archflow
pnpm install --frozen-lockfile
pnpm build
```

Unit file (`/etc/systemd/system/archflow.service`): note the server is
started via `pnpm exec next start` - passing `-p` through
`pnpm start -- -p ...` forwards a literal `--` that Next rejects.

```ini
[Unit]
Description=Archflow
After=network.target

[Service]
WorkingDirectory=/srv/archflow
ExecStart=/usr/local/bin/pnpm exec next start -p 3000 -H 127.0.0.1
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Then `systemctl daemon-reload && systemctl enable --now archflow` and
front port 3000 with your existing proxy as above (loopback bind +
proxy timeout 120 s for `/api/simulate`).

## MCP server

Not part of web hosting: `pnpm mcp` is a local stdio process each MCP
client spawns on its own machine (see `MCP.md`). If you want clients to
reach it on this VPS instead of cloning locally, point their host config
at SSH, e.g. `"command": "ssh", "args": ["user@your-vps", "cd /srv/archflow && pnpm mcp"]`
- no extra server process or port is exposed for it.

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
