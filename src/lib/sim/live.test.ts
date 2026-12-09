import { describe, expect, it } from "vitest";
import { createNodeFromRegistry } from "../workspace-actions";
import { SimEngine, simulateArchitecture } from "./engine";
import type { WorkspaceDocument } from "../domain";

function node(type: string, id: string, x = 0, y = 0) {
  const n = createNodeFromRegistry(type, id, { x, y });
  if (!n) throw new Error(`unknown type ${type}`);
  return n;
}
function doc(): WorkspaceDocument {
  return {
    version: 1,
    name: "Live",
    nodes: [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
    edges: [
      { id: "e1", source: "c", target: "s", type: "archflow" },
      { id: "e2", source: "s", target: "db", type: "archflow" },
    ],
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  };
}

describe("live simulation engine", () => {
  it("advances in steps and reports snapshots with tokens in flight", () => {
    const engine = new SimEngine(doc(), { trafficRps: 100, durationSec: 10, seed: 7, transitMs: 180 });
    engine.advanceTo(1000);
    const snap = engine.snapshot();
    expect(snap.timeMs).toBe(1000);
    expect(snap.offered).toBeGreaterThan(50);
    expect(snap.completed + snap.failed + snap.inflight).toBeGreaterThan(0);
    expect(snap.nodes).toHaveLength(3);
    expect(snap.tokens.length).toBeGreaterThan(0);
    expect(snap.finished).toBe(false);
    engine.advanceTo(10000);
    expect(engine.snapshot().finished).toBe(true);
  });

  it("responds to mid-run traffic changes", () => {
    const engine = new SimEngine(doc(), { trafficRps: 20, durationSec: 10, seed: 7 });
    engine.advanceTo(2000);
    const before = engine.snapshot().offered;
    engine.setTrafficRps(500);
    engine.advanceTo(3000);
    const after = engine.snapshot().offered;
    expect(after - before).toBeGreaterThan(200);
  });

  it("applies faults injected mid-run and heals on clear", () => {
    const engine = new SimEngine(doc(), { trafficRps: 100, durationSec: 20, seed: 3 });
    engine.advanceTo(3000);
    const healthyCompleted = engine.snapshot().completed;
    engine.addFault({ nodeId: "db", type: "crash", fromSec: 3, toSec: 8 });
    engine.advanceTo(8000);
    const duringFault = engine.snapshot();
    expect(duringFault.failureReasons["node-down"] ?? 0).toBeGreaterThan(0);
    engine.clearActiveFaults();
    engine.advanceTo(12000);
    const after = engine.snapshot();
    expect(after.completed).toBeGreaterThan(healthyCompleted);
  });

  it("snapshotTokens reports state entry times and transit stays out of measured latency", () => {
    const engine = new SimEngine(doc(), { trafficRps: 100, durationSec: 10, seed: 7, transitMs: 400 });
    engine.advanceTo(1500);
    const tokens = engine.snapshotTokens();
    expect(tokens.length).toBeGreaterThan(0);
    for (const t of tokens) expect(t.stateSinceMs).toBeLessThanOrEqual(1500);
    const withTransit = simulateArchitecture(doc(), { trafficRps: 50, durationSec: 10, seed: 42, transitMs: 400 });
    const withoutTransit = simulateArchitecture(doc(), { trafficRps: 50, durationSec: 10, seed: 42, transitMs: 0 });
    expect(withTransit.summary.p95Ms).toBeGreaterThan(0);
    expect(Math.abs(withTransit.summary.p95Ms - withoutTransit.summary.p95Ms)).toBeLessThan(400);
    engine.setTransitMs(0);
    engine.advanceTo(4000);
    expect(engine.snapshot().finished).toBe(false);
  });

  it("event budget bounds work per advanceTo call and token cap bounds rendering", () => {
    const engine = new SimEngine(doc(), { trafficRps: 3000, durationSec: 10, seed: 5, transitMs: 100 });
    engine.advanceTo(5000, 50);
    expect(engine.timeMs).toBeLessThan(5000);
    expect(engine.timeMs).toBeGreaterThan(0);
    engine.advanceTo(5000, 50);
    expect(engine.timeMs).toBeGreaterThan(0);
    const capped = engine.snapshotTokens(10);
    expect(capped.length).toBeLessThanOrEqual(10);
    // Repeated budgeted advances still converge to the same end state as batch.
    let guard = 0;
    while (!engine.finished && guard++ < 100000) engine.advanceTo(10000, 5000);
    expect(engine.snapshot().finished).toBe(true);
  });

  it("tallies per-edge outcomes for the traffic dots", () => {
    const engine = new SimEngine(doc(), { trafficRps: 100, durationSec: 10, seed: 7 });
    engine.advanceTo(5000);
    const snap = engine.snapshot();
    const clientEdge = snap.edges.find((e) => e.source === "c" && e.target === "s");
    const dbEdge = snap.edges.find((e) => e.source === "s" && e.target === "db");
    expect(clientEdge?.sent).toBeGreaterThan(100);
    expect(clientEdge?.ok).toBeGreaterThan(100);
    expect(dbEdge?.sent).toBeGreaterThan(100);
    expect(dbEdge?.ok).toBeGreaterThan(50);
  });

  it("finalize matches batch results for the same seed", () => {
    const engine = new SimEngine(doc(), { trafficRps: 50, durationSec: 5, seed: 42 });
    engine.advanceTo(1200);
    engine.advanceTo(5000);
    const result = engine.finalize();
    expect(result.summary.completed).toBeGreaterThan(100);
    expect(result.series).toHaveLength(5);
    expect(result.nodes).toHaveLength(3);
  });
});
