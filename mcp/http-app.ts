/**
 * Streamable HTTP transport for the Buildsys MCP tools.
 *
 * Reuses the same handlers as stdio (`src/lib/mcp/tools.ts`) so a remote
 * client sees identical list/create/validate/simulate behaviour. Pattern
 * matches Applicable's MCP HTTP service (POST/GET `/` and `/mcp`, GET `/health`).
 */

import { timingSafeEqual } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { MCP_HANDLERS, MCP_TOOLS, storedDesign } from "../src/lib/mcp/tools";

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
      const result = await handler(args);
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

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type McpGateEnv = Record<string, string | undefined>;

/**
 * Pre-launch gate. While MCP_PRELAUNCH=1, every MCP request needs
 * `Authorization: Bearer <MCP_ACCESS_TOKEN>`; with no token configured the
 * gate stays closed rather than falling open.
 */
export function mcpAccessGuard(env: McpGateEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (env.MCP_PRELAUNCH !== "1") return next();
    const expected = env.MCP_ACCESS_TOKEN ?? "";
    const header = req.headers.authorization ?? "";
    const given = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (expected.length > 0 && tokenMatches(given, expected)) return next();
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Buildsys MCP opens at launch." },
      id: null,
    });
  };
}

/** Express app: health + Streamable HTTP MCP at `/` and `/mcp`. */
export function createMcpHttpApp(env: McpGateEnv = process.env) {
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

  /* Designs are public by unguessable id: the link is what the user shares. */
  app.get("/designs/:file", (req, res) => {
    const id = String(req.params.file).replace(/\.json$/, "");
    const doc = storedDesign(id);
    res.set("Access-Control-Allow-Origin", "*");
    if (!doc) {
      res.status(404).json({ error: "Design not found or expired. Ask the assistant to create it again." });
      return;
    }
    const slug = doc.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "design";
    res.set("Content-Disposition", `attachment; filename="${slug}.json"`);
    res.type("application/json").send(JSON.stringify(doc, null, 2));
  });

  app.get("/open/:id", (req, res) => {
    const id = String(req.params.id);
    const appUrl = env.BUILDSYS_APP_URL?.replace(/\/+$/, "");
    const publicUrl = env.MCP_PUBLIC_URL?.replace(/\/+$/, "");
    if (!appUrl || !publicUrl) {
      res.status(404).type("text/plain").send(storedDesign(id) ? "Opening designs is not configured on this server." : "Design not found or expired. Ask the assistant to create it again.");
      return;
    }
    /* Expired ids still redirect: the workspace fetches the 404 and explains it in the app. */
    const file = `${publicUrl}/designs/${encodeURIComponent(id)}.json`;
    res.redirect(302, `${appUrl}/workspace?import=${encodeURIComponent(file)}`);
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

  const guard = mcpAccessGuard(env);
  for (const path of ["/", "/mcp"] as const) {
    app.post(path, guard, (req, res) => void handleMcp(req, res));
    app.get(path, guard, (req, res) => void handleMcp(req, res));
    app.delete(path, methodNotAllowed);
  }

  return app;
}
