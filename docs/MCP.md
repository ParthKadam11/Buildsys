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

Typical loop: `list_components` to pick parts, `get_component` for the
details, `create_design` to compose, `validate_design` to check,
`simulate_design` to measure, then adjust (add instances, insert a cache
or queue) and re-simulate. All designs are validated on the way in -
unknown types, dangling edges and malformed fault entries come back as
named errors the model can fix, in the same spirit as the engine's own
fault sanitizer.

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
