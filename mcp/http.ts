/**
 * Buildsys MCP server (Streamable HTTP).
 *
 * Run:  pnpm mcp:http
 * Docker: buildsys-mcp service (see docker-compose.yml).
 */

import { createMcpHttpApp } from "./http-app";

const port = Number(process.env.MCP_HTTP_PORT ?? 3100);

const app = createMcpHttpApp();
const server = app.listen(port, "0.0.0.0", () => {
  process.stderr.write(
    `buildsys MCP (Streamable HTTP) listening on :${port}  POST/GET /  GET /health\n`,
  );
});

const shutdown = (signal: string) => {
  process.stderr.write(`Received ${signal}, shutting down MCP…\n`);
  server.close(() => process.exit(0));
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
