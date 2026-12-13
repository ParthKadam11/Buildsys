/**
 * Streamable HTTP transport for the Buildsys MCP tools.
 *
 * Reuses the same handlers as stdio (`src/lib/mcp/tools.ts`) so a remote
 * client sees identical list/create/validate/simulate behaviour. Pattern
 * matches Applicable's MCP HTTP service (POST/GET `/` and `/mcp`, GET `/health`).
 */

import express, { type Request, type Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { MCP_HANDLERS, MCP_TOOLS } from "../src/lib/mcp/tools";

const SERVER_INFO = { name: "buildsys", version: "0.1.0" };

function createBuildsysMcpServer(): Server {
  const server = new Server(SERVER_INFO, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: MCP_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema as {
        type: "object";
        properties?: Record<string, unknown>;
        required?: string[];
        [key: string]: unknown;
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const handler = MCP_HANDLERS[name];
    if (!handler) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: `unknown tool "${name}". Available: ${Object.keys(MCP_HANDLERS).join(", ")}`,
          },
        ],
      };
    }
    try {
      const result = handler(args);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
      };
    }
  });

  return server;
}

/** Express app: health + Streamable HTTP MCP at `/` and `/mcp`. */
export function createMcpHttpApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "4mb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      ok: true,
      service: "buildsys-mcp",
      version: SERVER_INFO.version,
      ts: new Date().toISOString(),
    });
  });

  const handleMcp = async (req: Request, res: Response) => {
    const server = createBuildsysMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("[mcp:http]", err instanceof Error ? err.message : err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    } finally {
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
    }
  };

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    });
  };

  for (const path of ["/", "/mcp"] as const) {
    app.post(path, (req, res) => void handleMcp(req, res));
    app.get(path, (req, res) => void handleMcp(req, res));
    app.delete(path, methodNotAllowed);
  }

  return app;
}
