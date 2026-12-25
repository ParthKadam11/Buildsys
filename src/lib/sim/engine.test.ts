import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { createExampleArchitecture } from "../example";
import { createNodeFromRegistry } from "../workspace-actions";
import { simulateArchitecture, type SimulateOptions } from "./engine";
import { buildTopology } from "./topology";
import type { WorkspaceDocument } from "../domain";

function docWith(nodes: WorkspaceDocument["nodes"], edges: WorkspaceDocument["edges"]): WorkspaceDocument {
  return { version: 1, name: "Test", nodes, edges, snapToGrid: true, selectedNodeId: null, onboardingDismissed: true };
}
function node(type: string, id: string, x = 0, y = 0) {
  const n = createNodeFromRegistry(type, id, { x, y });
  if (!n) throw new Error(`unknown type ${type}`);
  return n;
}
const baseOpts: SimulateOptions = { trafficRps: 50, durationSec: 10, seed: 42 };

describe("simulation engine", () => {
  it("completes most requests at low load", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "db", type: "buildsys" },
      ],
    );
    const result = simulateArchitecture(doc, baseOpts);
    expect(result.summary.offered).toBeGreaterThan(400);
    expect(result.summary.successRate).toBeGreaterThan(0.95);
    expect(result.summary.p95Ms).toBeGreaterThan(0);
    expect(Number.isFinite(result.summary.p99Ms)).toBe(true);
  });

  it("is deterministic for the same seed", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200)],
      [{ id: "e1", source: "c", target: "s", type: "buildsys" }],
    );
    const a = simulateArchitecture(doc, baseOpts);
    const b = simulateArchitecture(doc, baseOpts);
    expect(a.summary.completed).toBe(b.summary.completed);
    expect(a.summary.p95Ms).toBe(b.summary.p95Ms);
  });

  it("sheds load and names a bottleneck when overloaded", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "db", type: "buildsys" },
      ],
    );
    const result = simulateArchitecture(doc, { trafficRps: 5000, durationSec: 5, seed: 7 });
    expect(result.summary.failed).toBeGreaterThan(0);
    expect(result.summary.bottleneckNodeId).not.toBeNull();
    expect(result.summary.explanations.length).toBeGreaterThan(0);
    const bottleneck = result.nodes.find((n) => n.id === result.summary.bottleneckNodeId);
    // The server sheds at its own queue: every slot is held through a
    // database call while the database (about 2/3 busy, never queueing) has
    // headroom, so the server's slots are the limit and the advice says so.
    expect(result.summary.bottleneckNodeId).toBe("s");
    expect(bottleneck?.queueLimit).toBeGreaterThan(0);
    expect(bottleneck?.maxQueueDepth).toBe(bottleneck?.queueLimit);
    expect(result.summary.explanations[0]).toMatch(/holds a slot through Database/);
  });

  it("cache hits reduce downstream database work", () => {
    const withCache = docWith(
      [node("client", "c"), node("server", "s", 200), node("cache", "cache", 400), node("database", "db", 600)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "cache", type: "buildsys" },
        { id: "e3", source: "cache", target: "db", type: "buildsys" },
      ],
    );
    const withoutCache = docWith(
      [node("client", "c"), node("server", "s", 200), node("database", "db", 600)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "db", type: "buildsys" },
      ],
    );
    const a = simulateArchitecture(withCache, baseOpts);
    const b = simulateArchitecture(withoutCache, baseOpts);
    const dbA = a.nodes.find((n) => n.id === "db")?.processed ?? 0;
    const dbB = b.nodes.find((n) => n.id === "db")?.processed ?? 0;
    expect(dbA).toBeLessThan(dbB * 0.5);
    expect(a.nodes.find((n) => n.id === "cache")?.droppedCacheHits).toBeGreaterThan(0);
  });

  it("queues accept work asynchronously and workers complete jobs", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), node("worker", "w", 600)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "q", type: "buildsys" },
        { id: "e3", source: "q", target: "w", type: "buildsys" },
      ],
    );
    const result = simulateArchitecture(doc, { trafficRps: 200, durationSec: 10, seed: 3 });
    expect(result.summary.acceptedAsync).toBeGreaterThan(0);
    expect(result.summary.jobsCompleted).toBeGreaterThan(0);
    expect(result.summary.successRate).toBeGreaterThan(0.9);
  });

  it("rate limiter rejects excess traffic", () => {
    const limiter = node("rate-limiter", "rl", 200);
    limiter.data.config = { rateLimitRps: 10, burst: 5 };
    const doc = docWith(
      [node("client", "c"), limiter, node("server", "s", 400)],
      [
        { id: "e1", source: "c", target: "rl", type: "buildsys" },
        { id: "e2", source: "rl", target: "s", type: "buildsys" },
      ],
    );
    const result = simulateArchitecture(doc, { trafficRps: 200, durationSec: 5, seed: 11 });
    expect(result.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(100);
  });

  it("crash fault on the database causes failures in its window", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "db", type: "buildsys" },
      ],
    );
    const healthy = simulateArchitecture(doc, baseOpts);
    const crashed = simulateArchitecture(doc, {
      ...baseOpts,
      faults: [{ nodeId: "db", type: "crash", fromSec: 2, toSec: 8 }],
    });
    expect(crashed.summary.successRate).toBeLessThan(healthy.summary.successRate);
    expect(crashed.summary.failureReasons["crashed"] ?? 0).toBeGreaterThan(0);
  });

  it("runs the example architecture end to end", () => {
    const result = simulateArchitecture(createExampleArchitecture(), { trafficRps: 100, durationSec: 10, seed: 42 });
    expect(result.summary.completed).toBeGreaterThan(0);
    expect(result.series).toHaveLength(10);
    expect(result.nodes).toHaveLength(4);
    // Cache misses continue to the database.
    const db = result.nodes.find((n) => n.id === "example-db");
    const cache = result.nodes.find((n) => n.id === "example-cache");
    expect(db?.processed).toBeGreaterThan(0);
    expect(cache?.processed).toBeGreaterThan(0);
  });

  it("rejects runs with no entry component", () => {
    const doc = docWith([node("server", "a"), node("server", "b", 200)], [
      { id: "e1", source: "a", target: "b", type: "buildsys" },
      { id: "e2", source: "b", target: "a", type: "buildsys" },
    ]);
    // a<->b cycle has no indegree-0 node and no client: entryNodes empty.
    // (server has no client here, so this must throw)
    expect(() => simulateArchitecture(doc, baseOpts)).toThrow(/entry component/);
  });

  it("matches a direct vendor Engine run on the same topology and seed", () => {
    const doc = docWith(
      [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
      [
        { id: "e1", source: "c", target: "s", type: "buildsys" },
        { id: "e2", source: "s", target: "db", type: "buildsys" },
      ],
    );
    const batch = simulateArchitecture(doc, baseOpts);

    // The live adapter also enables edge outcomes; that must not change the run.
    const engine = new Engine(buildTopology(doc, { trafficRps: baseOpts.trafficRps }), baseOpts.seed);
    engine.setEdgeOutcomes(true);
    engine.startTally();
    for (let elapsed = 0; elapsed < baseOpts.durationSec * 1000; elapsed += 100) engine.advance(100);
    engine.stopTally();
    const tally = engine.readTally();
    expect(tally).not.toBeNull();
    expect(batch.summary.offered).toBe(tally!.arrived);
    expect(batch.summary.completed).toBe(tally!.completed);
    expect(batch.summary.failed).toBe(tally!.failed);
    const sorted = Float64Array.from(tally!.latencies).sort();
    const expectedP95 = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
    expect(batch.summary.p95Ms).toBe(expectedP95);
  });
});
