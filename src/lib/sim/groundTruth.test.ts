import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { NodeConfig, NodeKind, NodeStats, Topology } from "../../vendor/sim/sim/types";
import { readoutFor } from "../../vendor/sim/components/Canvas";

/*
 * Upstream components checked against answers worked out by hand before the
 * run: deterministic service times (serviceCv 0) so queueing theory gives
 * exact values, and long runs where a rate is rolled so the sampling error is
 * small next to the tolerance.
 */

type Spec = [id: string, kind: NodeKind, config?: Partial<NodeConfig>];

function run(nodes: Spec[], edges: [string, string][], ms = 30_000, seed = 7) {
  const topology: Topology = {
    nodes: nodes.map(([id, kind, config]) => ({
      id,
      kind,
      label: id,
      x: 0,
      y: 0,
      config: { ...defaultConfig(kind), ...config },
    })),
    edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to, weight: 1 })),
  };
  const engine = new Engine(topology, seed);
  engine.advance(5_000);
  engine.startTally();
  for (let t = 0; t < ms; t += 100) engine.advance(100);
  engine.stopTally();
  const tally = engine.readTally()!;
  const snapshot = engine.snapshot();
  const latencies = Float64Array.from(tally.latencies).sort();
  const p50 = latencies[Math.ceil(0.5 * latencies.length) - 1] ?? 0;
  const stats = (id: string): NodeStats => snapshot.nodes[id]!;
  const card = (id: string) => {
    const node = topology.nodes.find((n) => n.id === id)!;
    return readoutFor(node.kind, stats(id), node.config);
  };
  return { tally, p50, stats, card };
}

const client = (rps: number): Spec => ["c", "client", { rps, timeoutMs: 60_000, retries: 0 }];
const server = (id: string, extra: Partial<NodeConfig> = {}): Spec => [
  id,
  "service",
  { capacity: 4, serviceMs: 20, serviceCv: 0, queueLimit: 10_000, errorRate: 0, ...extra },
];

describe("upstream engine numbers match hand-worked answers", () => {
  it("a lightly loaded server: utilisation, Little's law, throughput and latency", () => {
    // λ = 100/s, S = 20ms, c = 4: ρ = λS/c = 0.5, L = λS = 2 in service.
    const r = run([client(100), server("s")], [["c", "s"]]);
    const s = r.stats("s");
    expect(s.utilization).toBeCloseTo(0.5, 2);
    expect(s.inFlight).toBe(2);
    expect(s.throughput).toBeCloseTo(100, 0);
    expect(s.p50).toBe(20);
    expect(s.p99).toBe(20);
    expect(r.tally.arrived).toBe(3000);
    expect(r.tally.completed).toBe(3000);
    expect(r.p50).toBe(20);
    expect(r.card("s").primary).toEqual(expect.objectContaining({ value: "50%" }));
    expect(r.card("c").primary.value).toBe("100/s");
  });

  it("an overloaded server caps at c/S, sheds the rest and queues to its limit", () => {
    // Capacity c/S = 4/0.02 = 200/s of 300/s offered: 100/s shed, a third failing.
    // A full queue of 50 drains at 200/s, so a request waits 250ms + 20ms service.
    const r = run([client(300), server("s", { queueLimit: 50 })], [["c", "s"]]);
    const s = r.stats("s");
    expect(s.throughput).toBeCloseTo(200, 0);
    expect(s.shedRate).toBeCloseTo(100, 0);
    expect(s.queued).toBe(50);
    expect(r.tally.failed / r.tally.arrived).toBeCloseTo(1 / 3, 2);
    expect(r.p50).toBeGreaterThan(260);
    expect(r.p50).toBeLessThan(280);
    expect(r.card("c").b.value).toBe("33%");
  });

  it("a configured error rate is the failure rate clients see", () => {
    // 3000 requests at p = 0.1: one standard deviation is about 0.55%.
    const r = run([client(100), server("s", { errorRate: 0.1 })], [["c", "s"]]);
    expect(r.tally.failed / r.tally.arrived).toBeGreaterThan(0.1 - 0.0165);
    expect(r.tally.failed / r.tally.arrived).toBeLessThan(0.1 + 0.0165);
    expect(r.tally.failuresByReason).toEqual({ error: r.tally.failed });
  });

  it("a cache answers its configured share and sends only misses to the store", () => {
    for (const seed of [1, 2, 3]) {
      const r = run(
        [client(100), server("s"), ["k", "cache", { hitRate: 0.8 }], ["d", "db", { serviceCv: 0 }]],
        [["c", "s"], ["s", "k"], ["k", "d"]],
        60_000,
        seed,
      );
      // 6500 lookups at p = 0.8: one standard deviation is about 0.5%.
      const served = 1 - r.stats("d").totalCompleted / r.stats("k").totalCompleted;
      expect(Math.abs(served - 0.8)).toBeLessThan(0.02);
    }
  });

  it("a rate limiter admits its rate and refuses the rest", () => {
    const r = run(
      [client(100), ["r", "ratelimiter", { rateLimitRps: 50, burst: 10 }], server("s")],
      [["c", "r"], ["r", "s"]],
    );
    expect(r.stats("s").throughput).toBeCloseTo(50, 0);
    expect(r.tally.failuresByReason.throttled! / r.tally.arrived).toBeCloseTo(0.5, 2);
  });

  it("a caller's latency is its own work plus the call it waits on", () => {
    const r = run(
      [client(100), server("s"), ["d", "db", { capacity: 8, serviceMs: 10, serviceCv: 0 }]],
      [["c", "s"], ["s", "d"]],
    );
    expect(r.stats("d").p50).toBe(10);
    expect(r.stats("s").p50).toBe(30);
    expect(r.p50).toBe(30);
  });

  it("workers behind a queue drain it at the offered rate", () => {
    const r = run(
      [client(100), server("s"), ["q", "queue"], ["w", "worker", { capacity: 4, serviceMs: 20, serviceCv: 0 }]],
      [["c", "s"], ["s", "q"], ["q", "w"]],
    );
    const w = r.stats("w");
    expect(w.throughput).toBeCloseTo(100, 0);
    expect(w.utilization).toBeCloseTo(0.5, 2);
    expect(r.stats("q").queued).toBe(0);
  });

  it("a load balancer loses nothing across its backends", () => {
    const r = run(
      [client(150), ["l", "lb"], server("a"), server("b"), server("x")],
      [["c", "l"], ["l", "a"], ["l", "b"], ["l", "x"]],
    );
    const sum = r.stats("a").totalCompleted + r.stats("b").totalCompleted + r.stats("x").totalCompleted;
    expect(sum).toBe(r.stats("l").totalCompleted);
    expect(r.tally.completed).toBe(r.tally.arrived);
  });
});
