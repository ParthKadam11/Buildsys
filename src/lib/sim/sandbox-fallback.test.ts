import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import type { WorkspaceDocument } from "../domain";
import { MCP_HANDLERS } from "../mcp/tools";
import { createBuildsysEdge, createNodeFromRegistry } from "../workspace-actions";
import { buildTopology } from "./topology";

function make(specs: Array<[string, string, Record<string, unknown>?, number?]>, wires: Array<[string, string, ("fallback")?]>): WorkspaceDocument {
  return {
    version: 1,
    name: "Regression",
    nodes: specs.map(([id, type, config = {}, replicas = 1], i) => {
      const n = createNodeFromRegistry(type, id, { x: i * 300, y: 0 })!;
      return { ...n, data: { ...n.data, config: { ...n.data.config, ...config }, resources: { ...n.data.resources, replicas } } };
    }),
    edges: wires.map(([a, b, mode], i) => {
      const e = createBuildsysEdge(a, b, `e${i}`);
      return mode ? { ...e, data: { ...e.data, mode } } : e;
    }),
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  } as WorkspaceDocument;
}

describe("sandbox pool and fallback connections", () => {
  it.each([
    [1, 1],
    [4, 1],
    [4, 4],
    [4, 6],
  ])("gives each of %i containers (resources %i) one slot and drains its queue", (replicas, resources) => {
    const document = make(
      [
        ["c", "client", { timeoutMs: 60000 }],
        ["sb", "sandbox-pool", { replicas, execMeanMs: 300, coldStartMs: 0, timeoutRatePct: 0, oomRatePct: 0, queueLimit: 256 }, resources],
      ],
      [["c", "sb"]],
    );
    const topology = buildTopology(document, { trafficRps: 40, seed: 1 });
    const engine = new Engine(topology, 1);
    const slots = Math.max(replicas, resources);
    let maxBusy = 0;
    let maxQueued = 0;
    for (let i = 0; i < 10; i++) {
      engine.advance(100);
      const s = engine.snapshot().nodes.sb;
      maxBusy = Math.max(maxBusy, s.inFlight);
      maxQueued = Math.max(maxQueued, s.queued);
    }
    expect(maxBusy).toBe(slots);
    expect(maxQueued).toBeGreaterThan(0);

    engine.updateNodeConfig("c", { rps: 0 });
    for (let i = 0; i < 400; i++) engine.advance(100);
    const end = engine.snapshot().nodes;
    expect(end.sb.queued).toBe(0);
    expect(end.sb.inFlight).toBe(0);
    expect(end.c.totalCompleted).toBeGreaterThan(slots);
  });

  it("warns when a fallback connection does not start at a circuit breaker", () => {
    const nodes = [
      { id: "c", type: "client" },
      { id: "r", type: "model-router" },
      { id: "b", type: "circuit-breaker" },
      { id: "a", type: "server" },
      { id: "z", type: "server" },
    ];
    const edges = (from: string) => [
      { from: "c", to: "r" }, { from: "r", to: "b" }, { from: "b", to: "a" },
      { from, to: "z", mode: "fallback" },
    ];
    const bad = MCP_HANDLERS.create_design({ nodes, edges: edges("r") }) as { warnings: string[]; document: WorkspaceDocument };
    expect(bad.warnings.join("\n")).toContain("fallback connection r -> z is never used");
    const checked = MCP_HANDLERS.validate_design({ document: bad.document }) as { warnings: string[] };
    expect(checked.warnings.join("\n")).toContain("fallback connection r -> z is never used");
    const topology = buildTopology(bad.document, { trafficRps: 1, seed: 1 });
    const topo = MCP_HANDLERS.validate_design({ topology }) as { warnings: string[] };
    expect(topo.warnings.join("\n")).toContain("fallback connection r -> z is never used");

    const good = MCP_HANDLERS.create_design({ nodes, edges: edges("b") }) as { warnings: string[] };
    expect(good.warnings.join("\n")).not.toContain("never used");
  });
});
