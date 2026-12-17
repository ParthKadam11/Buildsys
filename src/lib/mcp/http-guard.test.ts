import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpHttpApp, type McpGateEnv } from "../../../mcp/http-app";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function start(env: McpGateEnv): Promise<string> {
  const server = createMcpHttpApp(env).listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((r) => server.once("listening", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function listTools(base: string, token?: string) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

describe("mcp pre-launch gate", () => {
  it("rejects anonymous and wrong-token requests but keeps health open", async () => {
    const base = await start({ MCP_PRELAUNCH: "1", MCP_ACCESS_TOKEN: "secret-token" });
    expect((await listTools(base)).status).toBe(401);
    expect((await listTools(base, "wrong")).status).toBe(401);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it("serves requests that carry the token", async () => {
    const base = await start({ MCP_PRELAUNCH: "1", MCP_ACCESS_TOKEN: "secret-token" });
    const res = await listTools(base, "secret-token");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("create_design");
  });

  it("stays closed when no token is configured", async () => {
    const base = await start({ MCP_PRELAUNCH: "1" });
    expect((await listTools(base)).status).toBe(401);
    expect((await listTools(base, "")).status).toBe(401);
  });

  it("is open when the gate is off", async () => {
    const base = await start({});
    expect((await listTools(base)).status).toBe(200);
  });
});
