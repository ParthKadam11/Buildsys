import type { BuildsysEdge, BuildsysNode, WorkspaceDocument } from "./domain";

/** Grid pitch for 216px cards: a 64px gutter across, and 28px below a card's open 252px drawer. */
const COL = 280;
const ROW = 280;
const at = (col: number, row: number) => ({ x: 80 + col * COL, y: 80 + row * ROW });

/**
 * A small starter architecture: client → server, with the server reading a
 * cache and a database. Enough to press play and see latency/queues without
 * a crowded first canvas.
 */
export function createExampleArchitecture(): WorkspaceDocument {
  const nodes: BuildsysNode[] = [
    {
      id: "example-client",
      type: "buildsys",
      position: at(0, 1),
      data: {
        registryType: "client",
        label: "Web Client",
        description: "Initiates user requests.",
        config: { timeoutMs: 5000 },
        resources: { capacity: "25k users", latencyMs: 40, replicas: 1 },
      },
    },
    {
      id: "example-server",
      type: "buildsys",
      position: at(1, 1),
      data: {
        registryType: "server",
        label: "Application Server",
        description: "Handles requests and talks to data stores.",
        config: {},
        resources: { capacity: "4k rps", latencyMs: 55, replicas: 2 },
      },
    },
    {
      id: "example-cache",
      type: "buildsys",
      position: at(2, 0),
      data: {
        registryType: "cache",
        label: "Cache",
        description: "Speeds up frequent reads.",
        config: { hitRatePct: 80 },
        resources: { capacity: "16 GB", latencyMs: 2, replicas: 1 },
      },
    },
    {
      id: "example-db",
      type: "buildsys",
      position: at(2, 1),
      data: {
        registryType: "database",
        label: "Database",
        description: "Stores durable application records.",
        config: {},
        resources: { capacity: "2k tps", latencyMs: 8, replicas: 1 },
      },
    },
  ];

  const edges: BuildsysEdge[] = [
    { id: "edge-client-server", source: "example-client", target: "example-server", type: "buildsys", data: { protocol: "HTTPS" } },
    { id: "edge-server-cache", source: "example-server", target: "example-cache", type: "buildsys", data: { protocol: "TCP" } },
    { id: "edge-server-db", source: "example-server", target: "example-db", type: "buildsys", data: { protocol: "SQL" } },
  ];

  return {
    version: 1,
    name: "Example web architecture",
    nodes,
    edges,
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: false,
  };
}
