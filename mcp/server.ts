#!/usr/bin/env node
/**
 * Buildsys MCP server (stdio).
 *
 * Lets an MCP client (Claude Desktop, Claude Code, OpenCode, ...) list
 * components, compose a canvas system design, validate it and simulate
 * it with the same engine as the web app - no canvas interaction needed.
 *
 * Run:  pnpm mcp
 * Wire into a host config as:
 *   { "command": "pnpm", "args": ["mcp"], "cwd": "/path/to/Buildsys" }
 * (see docs/MCP.md). Protocol: newline-delimited JSON-RPC 2.0 on
 * stdio (initialize / ping / tools/list / tools/call); logs go to stderr.
 */

import { createInterface } from "node:readline";
import { MCP_HANDLERS, MCP_TOOLS } from "../src/lib/mcp/tools";

const SERVER_INFO = { name: "buildsys", version: "0.1.0" };
const DEFAULT_PROTOCOL = "2024-11-05";

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function send(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function reply(id: string | number | null, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function replyError(id: string | number | null, code: number, message: string): void {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handle(msg: RpcMessage): Promise<void> {
  const { method, params } = msg;
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;
  try {
    switch (method) {
      case "initialize": {
        const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : DEFAULT_PROTOCOL;
        reply(id, {
          protocolVersion: requested,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        });
        return;
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return;
      case "ping":
        reply(id, {});
        return;
      case "tools/list":
        reply(id, { tools: MCP_TOOLS });
        return;
      case "tools/call": {
        const name = typeof params?.name === "string" ? params.name : "";
        const args = (params?.arguments ?? {}) as Record<string, unknown>;
        const handler = MCP_HANDLERS[name];
        if (!handler) {
          reply(id, {
            isError: true,
            content: [{ type: "text", text: `unknown tool "${name}". Available: ${Object.keys(MCP_HANDLERS).join(", ")}` }],
          });
          return;
        }
        try {
          const result = await handler(args);
          reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
        } catch (err) {
          reply(id, {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          });
        }
        return;
      }
      default:
        if (!isNotification) replyError(id, -32601, `method not found: ${method ?? "(missing)"}`);
    }
  } catch (err) {
    if (!isNotification) {
      replyError(id, -32603, err instanceof Error ? err.message : String(err));
    }
  }
}

const rl = createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: RpcMessage;
  try {
    msg = JSON.parse(trimmed) as RpcMessage;
  } catch {
    replyError(null, -32700, "parse error: line is not valid JSON");
    return;
  }
  handle(msg);
});

process.stderr.write(`${SERVER_INFO.name} MCP server ready on stdio\n`);
