# Archflow MCP server

Archflow ships a local MCP (Model Context Protocol) server over stdio so an
MCP client - Claude Desktop, Claude Code, Cursor, OpenCode, or any other
MCP host - can compose canvas system designs and simulate them with the
same engine as the web app, without touching the canvas by hand.

The server is transport-only (`mcp/server.ts`, newline-delimited JSON-RPC
on stdin/stdout). All design logic lives in `src/lib/mcp/tools.ts` and
reuses the app's own registry, connection rules, topology builder and
batch simulation engine, so a design written over MCP behaves exactly as
it would on the canvas. There is no network listener: the host spawns
the server as a local process.

## Run it

From the repository root (after `pnpm install`):

```bash
pnpm mcp
```

## Connect a host

Generic `mcpServers` config (Claude Desktop, Claude Code, Cursor):

```json
{
  "mcpServers": {
    "archflow": {
      "command": "pnpm",
      "args": ["mcp"],
      "cwd": "/absolute/path/to/Archflow"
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
      "archflow": {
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
| `create_design` | Compose a design from `{id?, type, label?, config?, x?, y?}` nodes and `{from, to}` edges. Types accept registry names or vendor kinds; positions auto-layout by depth when omitted. Invalid edges are skipped and reported in `warnings`. Returns the Archflow workspace document. |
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
a standard Archflow workspace document; to open it in the app, save that
JSON to the browser's local storage under the key
`archflow.workspace.v1` (the same document `pnpm dev` loads on startup)
and reload the page. You can also keep iterating over MCP alone -
`simulate_design` accepts the returned document directly.

## Notes and limits

- Local stdio only; nothing is exposed on the network.
- Offered load is split evenly across client nodes, exactly as in the app;
  per-client `rps` config is overridden by the `trafficRps` argument.
- Topology inputs are sanitized entry by entry: dropped fault schedule
  entries are reported in `warnings` and the simulation runs without them.
- Deterministic: same document, traffic, duration and seed give byte-equal
  summaries, so models can A/B design variants reliably.
