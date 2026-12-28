# Buildsys MCP server

Buildsys ships a local MCP (Model Context Protocol) server over stdio so an
MCP client - Claude Desktop, Claude Code, Cursor, OpenCode, or any other
MCP host - can compose canvas system designs and simulate them with the
same engine as the web app, without touching the canvas by hand.

Transports are thin (`mcp/server.ts` stdio, `mcp/http.ts` Streamable HTTP).
All design logic lives in `src/lib/mcp/tools.ts` and reuses the app's own
registry, connection rules, topology builder and batch simulation engine,
so a design written over MCP behaves exactly as it would on the canvas.

## Run it

From the repository root (after `pnpm install`):

```bash
pnpm mcp        # stdio — local MCP hosts spawn this
pnpm mcp:http   # Streamable HTTP on :3100 (or MCP_HTTP_PORT)
```

On the VPS, Docker Compose runs HTTP MCP on loopback
`127.0.0.1:3031` (`buildsys-mcp` service). See `DEPLOY.md`.

Beta: `docker-compose.staging.yml` runs `buildsys-mcp-staging` on
`127.0.0.1:3041` with no bearer token, fronted by
`deploy/nginx/enable-buildsys-staging-mcp.sh` at `https://betamcp.buildsys.xyz`.
Staging deploys run from the `staging` branch and health-check both ports.

## Connect a host

**Local stdio** (Claude Desktop, Claude Code, Cursor):

```json
{
  "mcpServers": {
    "buildsys": {
      "command": "pnpm",
      "args": ["mcp"],
      "cwd": "/absolute/path/to/this-repo"
    }
  }
}
```

**Remote HTTP** (after you point a domain at the VPS MCP):

```json
{
  "mcpServers": {
    "buildsys": {
      "url": "https://mcp.your-domain"
    }
  }
}
```

OpenCode (project `opencode.jsonc` in the repository root). This server
speaks the classic `initialize` handshake, so pin `protocol: "legacy"`
to skip the newer revision probe:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "buildsys": {
        "type": "local",
        "command": ["pnpm", "mcp"],
        "cwd": ".",
        "protocol": "legacy"
      }
    }
  }
}
```

The `cwd` matters: `pnpm mcp` must run inside this repository so the
local `tsx` install resolves.

## Tools

| Tool | What it does |
|---|---|
| `list_components` | List placeable components, optionally filtered by `category` or free-text `query`. Returns registry types for `create_design`. |
| `get_component` | One component in depth: description, learning notes (what/why/behaviour), config schema key, registry defaults, mapped vendor kind. Accepts a registry type (`inference-service`) or a vendor kind (`inference`). |
| `create_design` | Compose a design from `{id?, type, label?, config?, x?, y?}` nodes and `{from, to}` edges. Types accept registry names or vendor kinds; positions auto-layout by depth when omitted. Invalid edges are skipped and reported in `warnings`. Returns the Buildsys workspace document. |
| `validate_design` | Check a workspace document or a vendor topology: schema/kind errors, dropped fault entries, invalid connections, unreachable components, missing client. Returns `{ok, errors, warnings}`. |
| `simulate_design` | Run the batch engine on a document or topology: `trafficRps`, `durationSec`, `seed`, optional timeout/retry overrides and fault schedule. Returns exact totals (offered/completed/failed, failure reasons, p50/p95/p99), the per-node table, bottleneck and any warnings. |
| `get_simulation` | Poll a background simulation by `jobId`. Finished runs are kept for 15 minutes. |
| `design_from_infra` | Reverse-engineer a design from infra files: pass `repoUrl` (a public github.com repo, optionally `/tree/<branch>/<subpath>`) or `files: [{path, content}]`, plus optional `profiles` and `trafficRps`. Returns the design (`designId`, `openUrl`, `downloadUrl`) with `detectedServices`, `connections` (each edge with its evidence), `skippedServices`, `fetchedFiles` when `repoUrl` was used, and `assumptions`. |

Typical loop: `list_components` to pick parts, `get_component` for the
details, `create_design` to compose, `validate_design` to check,
`simulate_design` to measure, then adjust (add instances, insert a cache
or queue) and re-simulate. All designs are validated on the way in -
unknown types, dangling edges and malformed fault entries come back as
named errors the model can fix, in the same spirit as the engine's own
fault sanitizer.

## Simulating a real repository

`design_from_infra` turns infrastructure files into a design, then
`simulate_design` measures it. It reads these inputs:

- **`repoUrl`** (public github.com only): lists the repository tree and fetches
  at most 12 infra files: compose, Kubernetes manifests (in
  `k8s/`, `kubernetes/`, `deploy/`, `manifests/`, `release/`), proxy configs,
  `.env.example`, and root `package.json` / `requirements.txt` only when there
  is no compose or Kubernetes file. Paths under `node_modules`, `tests`,
  `examples`, `docs` and similar are ignored. Nothing is cloned, indexed or stored.
- **`files`** (`[{path, content}]`): the same kinds of files, supplied directly.
  Use this for private repos or local checkouts.
- **`profiles`**: compose profiles to treat as active. If omitted, the
  `COMPOSE_PROFILES` value in a passed env file is used.

How connections are inferred, strongest evidence first:

1. `depends_on` and Kubernetes `Service` selectors (`evidence: depends_on`).
2. Upstreams in nginx, Caddy or HAProxy configs (`proxy upstream in <file>`).
3. Host references in environment values or `env_file` contents
   (`env host reference`, `host in <file>`).
4. Guesses, labelled `inferred` or `assumed`: a service reading through a
   cache to a database (cache-aside), and a gateway with no upstream config
   fronting every server. Confirm these before trusting the numbers.

Other rules: a worker that depends on Redis is treated as a job queue, not a
cache, and its edges run queue → worker. Init and migration jobs, admin
tools (pgAdmin, Kibana, and similar), load generators, and services behind an
inactive profile are left out and listed in `skippedServices`. Load generators
are replaced by the synthetic client.

Known limits: Helm charts and Kustomize overlays are not rendered; service
roles are classified from names and images, so unusual names can be
misclassified; connections that only exist in application source code (for
example a hard-coded URL) are not visible; and services that read env files
that were not provided appear unwired, with an assumption that names them.

## Putting an MCP design on your canvas

The server does not reach into a running browser. `create_design` returns
a `designId` and a standard Buildsys workspace document. When the HTTP
server has `MCP_PUBLIC_URL` (and `BUILDSYS_APP_URL`) set, as on beta, it
also returns:

- `openUrl` (`/open/<id>`): redirects to `/workspace?import=<file url>`,
  which fetches the design and opens it on the canvas. The workspace only
  imports from `*.buildsys.xyz` and local hosts.
- `downloadUrl` (`/designs/<id>.json`): the design as a file to drop on the canvas.

Hosts should hand these links to the user rather than retyping the
document: a model copying 3-4KB of JSON by hand corrupts it easily. Pass
`designId` to `simulate_design` / `validate_design` instead of re-sending
the document. Designs live in server memory for 24h (max 500); a restart
forgets them, so call `create_design` again.

### Permanent workspace links

To publish a design without an expiry, save its exported workspace JSON in
`public/designs/<name>.json`, using lowercase letters, numbers, and hyphens.
After deployment, `/workspace?import=/designs/<name>.json` opens it in an
isolated tab. Published designs:

- `/workspace?import=/designs/chat-inference-service.json`
- `/workspace?import=/designs/post-training-rl-feedback-loop.json`
- `/workspace?import=/designs/llm-safety-gateway.json`

Otherwise open the document in `/workspace` any of these ways:

- Drop a `.json` file onto the canvas.
- Copy the JSON and paste it on the canvas (Ctrl/Cmd+V, outside a text field).
- Use **More actions → Import workspace JSON** to pick a file.

The importer (`src/lib/workspace-import.ts`) accepts the whole
`create_design` result (`{ document, warnings }`), a bare workspace
document (what **Export workspace JSON** writes), or a vendor topology
(`{ nodes: [{ id, kind }], edges: [{ from, to }] }`). JSON wrapped in a
markdown code fence or surrounded by chat prose is found automatically.
The import replaces the canvas as one undoable step; invalid designs are
rejected with a named reason. While a lesson is running, close it first.

You can also keep iterating over MCP alone - `simulate_design` accepts
the returned document directly.

## Notes and limits

- Only a circuit breaker switches traffic to a `fallback` connection.
  Creating or validating a design warns when a fallback connection starts
  at any other component.
- Stdio is local-process only. HTTP MCP binds loopback in Compose; expose
  it only through your reverse proxy + TLS.
- Offered load is split evenly across client nodes, exactly as in the app;
  per-client `rps` config is overridden by the `trafficRps` argument.
- Topology inputs are sanitized entry by entry: dropped fault schedule
  entries are reported in `warnings` and the simulation runs without them.
- Deterministic: same document, traffic, duration and seed give byte-equal
  summaries, so models can A/B design variants reliably.
- Clients time out at their own `config.timeoutMs` (default 1000ms); the
  `timeoutMs` argument does not apply to clients. To measure a design slower
  than a second (most designs with a self-hosted LLM), raise the client's
  timeout, or the run reports only timeouts.
- p50/p95/p99 cover completed requests only. When more than 1% fail, the
  summary's `explanations` says so; judge a latency target with
  `successRate`, never from p95 alone.
- A node's `avgLatencyMs` includes the downstream calls it waits on; its own
  cost is its value minus its slowest child's.
