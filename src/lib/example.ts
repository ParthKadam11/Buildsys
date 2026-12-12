import type { ArchflowEdge, ArchflowNode, WorkspaceDocument } from "./domain";

/** Grid pitch for 216×104 cards: a 64px horizontal and 56px vertical gutter. */
const COL = 280;
const ROW = 260;
const at = (col: number, row: number) => ({ x: 80 + col * COL, y: 80 + row * ROW });

export function createExampleArchitecture(): WorkspaceDocument {
  const nodes: ArchflowNode[] = [
    { id: "example-client", type: "archflow", position: at(0, 1), data: { registryType: "client", label: "Web Client", description: "Initiates user requests.", config: { timeoutMs: 5000 }, resources: { capacity: "25k users", latencyMs: 40, replicas: 1 } } },
    { id: "example-cdn", type: "archflow", position: at(1, 0), data: { registryType: "cdn", label: "Static CDN", description: "Serves static assets near users.", config: { hitRatePct: 92 }, resources: { capacity: "10 TB/day", latencyMs: 35, replicas: 1 } } },
    { id: "example-gateway", type: "archflow", position: at(1, 1), data: { registryType: "api-gateway", label: "API Gateway", description: "Routes public API traffic.", config: {}, resources: { capacity: "8k rps", latencyMs: 12, replicas: 3 } } },
    { id: "example-cache", type: "archflow", position: at(2, 0), data: { registryType: "cache", label: "Session Cache", description: "Caches frequently read session data.", config: { hitRatePct: 80 }, resources: { capacity: "32 GB", latencyMs: 2, replicas: 3 } } },
    { id: "example-server", type: "archflow", position: at(2, 1), data: { registryType: "server", label: "Application Server", description: "Executes application workflows.", config: {}, resources: { capacity: "4k rps", latencyMs: 55, replicas: 4 } } },
    { id: "example-db", type: "archflow", position: at(3, 1), data: { registryType: "database", label: "Primary Database", description: "Stores durable application records.", config: {}, resources: { capacity: "2k tps", latencyMs: 8, replicas: 1 } } },
    { id: "example-queue", type: "archflow", position: at(3, 2), data: { registryType: "message-queue", label: "Work Queue", description: "Buffers asynchronous jobs.", config: {}, resources: { capacity: "100k jobs", latencyMs: 25, replicas: 3 } } },
    { id: "example-worker", type: "archflow", position: at(4, 2), data: { registryType: "worker", label: "Background Worker", description: "Processes queued jobs.", config: { replicas: 3 }, resources: { capacity: "1k jobs/min", latencyMs: 120, replicas: 3 } } },
  ];

  const edges: ArchflowEdge[] = [
    { id: "edge-client-cdn", source: "example-client", target: "example-cdn", type: "archflow", data: { protocol: "HTTPS" } },
    { id: "edge-client-gateway", source: "example-client", target: "example-gateway", type: "archflow", data: { protocol: "HTTPS" } },
    { id: "edge-gateway-cache", source: "example-gateway", target: "example-cache", type: "archflow", data: { protocol: "TCP" } },
    { id: "edge-gateway-server", source: "example-gateway", target: "example-server", type: "archflow", data: { protocol: "HTTP" } },
    { id: "edge-server-db", source: "example-server", target: "example-db", type: "archflow", data: { protocol: "SQL" } },
    { id: "edge-server-queue", source: "example-server", target: "example-queue", type: "archflow", data: { protocol: "AMQP" } },
    { id: "edge-queue-worker", source: "example-queue", target: "example-worker", type: "archflow", data: { protocol: "AMQP" } },
  ];

  return { version: 1, name: "Example web architecture", nodes, edges, snapToGrid: true, selectedNodeId: null, onboardingDismissed: false };
}
