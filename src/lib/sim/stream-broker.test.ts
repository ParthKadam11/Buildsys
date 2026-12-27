import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { readoutFor } from "../../vendor/sim/components/Canvas";
import { createNodeFromRegistry } from "../workspace-actions";
import type { WorkspaceDocument } from "../domain";
import { buildTopology } from "./topology";

function run(consumer: string, capacity: number, serviceMs: number) {
  const nodes = [["client", "c"], ["stream-broker", "b"], [consumer, "x"]].map(([type, id], i) => {
    const n = createNodeFromRegistry(type!, id!, { x: i * 300, y: 0 });
    if (!n) throw new Error(`unknown type ${type}`);
    return n;
  });
  const document = {
    version: 1,
    name: "broker",
    nodes,
    edges: [["c", "b"], ["b", "x"]].map(([source, target], i) => ({ id: `e${i}`, source, target, type: "buildsys" })),
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  } as unknown as WorkspaceDocument;
  const topology = buildTopology(document, { trafficRps: 200, seed: 1, timeoutMs: 0, retries: 0 });
  const x = topology.nodes.find((n) => n.id === "x")!;
  x.config = { ...x.config, capacity, serviceMs, serviceCv: 0 };
  const broker = topology.nodes.find((n) => n.id === "b")!;
  broker.config = { ...broker.config, queueLimit: 400 };
  const engine = new Engine(topology, 1);
  let maxInFlight = 0;
  for (let i = 0; i < 100; i++) {
    engine.advance(100);
    maxInFlight = Math.max(maxInFlight, engine.snapshot().nodes.b!.inFlight);
  }
  const stats = engine.snapshot().nodes.b!;
  return { stats, maxInFlight, health: readoutFor("streambroker", stats, broker.config).health };
}

describe("stream broker consumer concurrency", () => {
  it("uses a parallel consumer's capacity and stays healthy", () => {
    const r = run("server", 64, 80);
    expect(r.maxInFlight).toBeGreaterThan(4);
    expect(r.maxInFlight).toBeLessThanOrEqual(64);
    expect(r.stats.retentionDropRate ?? 0).toBe(0);
    expect(r.stats.consumerLag ?? 0).toBeLessThan(100);
    expect(r.health).toBe("ok");
  });

  it("still reports data loss when the consumer cannot keep up", () => {
    const r = run("server", 1, 80);
    expect(r.stats.retentionDropRate ?? 0).toBeGreaterThan(0);
    expect(r.health).toBe("danger");
  });

  it("keeps worker consumers to one delivery per partition", () => {
    const r = run("worker", 16, 80);
    expect(r.maxInFlight).toBeLessThanOrEqual(4);
  });
});
