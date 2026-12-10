import { describe, expect, it } from "vitest";
import { createNodeFromRegistry } from "../workspace-actions";
import { simulateArchitecture, type SimulateOptions } from "./engine";
import type { WorkspaceDocument } from "../domain";

/**
 * Behaviour contract for every component in composition: each scenario
 * encodes how the block behaves in a real system (per system-design
 * building blocks: LB health checks, token buckets, queue decoupling,
 * read replicas, breaker fail-fast, timeouts, cold starts, prefix limits)
 * and asserts the simulation reproduces it through the Archflow mapping.
 */

function node(type: string, id: string, x = 0, y = 0) {
  const n = createNodeFromRegistry(type, id, { x, y });
  if (!n) throw new Error(`unknown type ${type}`);
  return n;
}
type DocNode = ReturnType<typeof node>;
function doc(nodes: DocNode[], edges: [string, string][]) {
  return {
    version: 1,
    name: "Behaviour",
    nodes,
    edges: edges.map(([source, target], i) => ({ id: `e${i}`, source, target, type: "archflow" as const })),
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  } satisfies WorkspaceDocument;
}
const opts = (patch: Partial<SimulateOptions> = {}): SimulateOptions => ({
  trafficRps: 100,
  durationSec: 10,
  seed: 42,
  ...patch,
});
const byId = (r: ReturnType<typeof simulateArchitecture>, id: string) => r.nodes.find((n) => n.id === id);

describe("component behaviour in composition", () => {
  it("client+server at low load: nearly all succeed at service-time latency", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]),
      opts({ trafficRps: 50 }),
    );
    expect(r.summary.offered).toBeGreaterThan(400);
    expect(r.summary.offered).toBeLessThan(600);
    expect(r.summary.successRate).toBeGreaterThan(0.98);
    expect(r.summary.p50Ms).toBeGreaterThan(5);
    expect(r.summary.p50Ms).toBeLessThan(80);
  });

  it("load balancer splits traffic across both backends", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "lb"], ["lb", "a"], ["lb", "b"]],
      ),
      opts(),
    );
    expect(r.summary.successRate).toBeGreaterThan(0.95);
    expect(byId(r, "a")?.processed).toBeGreaterThan(250);
    expect(byId(r, "b")?.processed).toBeGreaterThan(250);
  });

  it("load balancer routes around a crashed backend (health checks)", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "lb"], ["lb", "a"], ["lb", "b"]],
      ),
      opts({ faults: [{ nodeId: "a", type: "crash", fromSec: 0, toSec: 10 }] }),
    );
    // A real LB stops sending to a dead backend; the survivor carries the load.
    expect(r.summary.successRate).toBeGreaterThan(0.8);
    expect(byId(r, "b")?.processed).toBeGreaterThan(500);
  });

  it("CDN absorbs most origin traffic at the edge", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("cdn", "cdn", 200), node("server", "s", 400)], [["c", "cdn"], ["cdn", "s"]]),
      opts(),
    );
    expect(byId(r, "s")?.processed ?? 0).toBeLessThan(r.summary.offered * 0.35);
    expect(r.summary.successRate).toBeGreaterThan(0.95);
  });

  it("api gateway rejects a small auth-failure share and otherwise passes traffic", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("api-gateway", "g", 200), node("server", "s", 400)], [["c", "g"], ["g", "s"]]),
      opts(),
    );
    const unauthorized = r.summary.failureReasons["unauthorized"] ?? 0;
    expect(unauthorized).toBeGreaterThan(r.summary.offered * 0.003);
    expect(unauthorized).toBeLessThan(r.summary.offered * 0.03);
    expect(r.summary.successRate).toBeGreaterThan(0.95);
  });

  it("database saturates at its slot ceiling and sheds the excess", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      ),
      // 600 rps offered vs db ceiling ~6 slots / 30ms = 200 rps.
      opts({ trafficRps: 600, durationSec: 8 }),
    );
    expect(r.summary.failed).toBeGreaterThan(100);
    expect(r.summary.bottleneckNodeId).toBe("db");
  });

  it("read replicas carry read load a single database cannot", () => {
    const edges: [string, string][] = [["c", "s"], ["s", "db"]];
    const withDb = doc([node("client", "c"), node("server", "s", 200), node("database", "db", 400)], edges);
    const withReplica = doc([node("client", "c"), node("server", "s", 200), node("read-replica", "db", 400)], edges);
    const dbRun = simulateArchitecture(withDb, opts({ trafficRps: 300, durationSec: 8 }));
    const replicaRun = simulateArchitecture(withReplica, opts({ trafficRps: 300, durationSec: 8 }));
    expect(replicaRun.summary.successRate).toBeGreaterThan(dbRun.summary.successRate + 0.15);
  });

  it("message queue decouples producers from slow workers", () => {
    const worker = node("worker", "w", 600);
    worker.data.resources.latencyMs = 200; // slow consumer: ~10 jobs/s at 2 replicas
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), worker],
        [["c", "s"], ["s", "q"], ["q", "w"]],
      ),
      opts({ trafficRps: 150 }),
    );
    // Producers still succeed (enqueue ack), backlog waits in the queue.
    expect(r.summary.successRate).toBeGreaterThan(0.9);
    expect(r.summary.acceptedAsync).toBeGreaterThan(800);
    expect(r.summary.jobsCompleted).toBeGreaterThan(0);
    expect(r.summary.jobsCompleted).toBeLessThan(r.summary.acceptedAsync);
  });

  it("more worker replicas complete more jobs", () => {
    const build = (replicas: number) => {
      const worker = node("worker", "w", 600);
      worker.data.resources.replicas = replicas;
      worker.data.config = { replicas }; // both replica fields, as the inspector exposes both
      worker.data.resources.latencyMs = 100;
      return doc(
        [node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), worker],
        [["c", "s"], ["s", "q"], ["q", "w"]],
      );
    };
    const one = simulateArchitecture(build(1), opts({ trafficRps: 300, durationSec: 8 }));
    const four = simulateArchitecture(build(4), opts({ trafficRps: 300, durationSec: 8 }));
    expect(four.summary.jobsCompleted).toBeGreaterThan(one.summary.jobsCompleted * 2);
  });

  it("stream broker delivers events to workers asynchronously", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("stream-broker", "b", 400), node("worker", "w", 600)],
        [["c", "s"], ["s", "b"], ["b", "w"]],
      ),
      opts({ trafficRps: 100, durationSec: 8 }),
    );
    expect(r.summary.acceptedAsync).toBeGreaterThan(300);
    expect(r.summary.jobsCompleted).toBeGreaterThan(100);
  });

  it("rate limiter admits its rate plus burst, throttles the rest", () => {
    const limiter = node("rate-limiter", "rl", 200);
    limiter.data.config = { rateLimitRps: 50, burst: 10 };
    const r = simulateArchitecture(
      doc([node("client", "c"), limiter, node("server", "s", 400)], [["c", "rl"], ["rl", "s"]]),
      opts(),
    );
    const throttled = r.summary.failureReasons["throttled"] ?? 0;
    expect(throttled).toBeGreaterThan(350);
    expect(r.summary.completed).toBeGreaterThan(450);
    expect(r.summary.completed).toBeLessThan(650);
  });

  it("circuit breaker fails fast once its downstream keeps failing", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("circuit-breaker", "cb", 200), node("server", "s", 400)],
        [["c", "cb"], ["cb", "s"]],
      ),
      opts({ faults: [{ nodeId: "s", type: "crash", fromSec: 0, toSec: 10 }] }),
    );
    expect(r.summary.failureReasons["rejected"] ?? 0).toBeGreaterThan(50);
    expect(r.summary.successRate).toBeLessThan(0.1);
  });

  it("serverless functions pay cold starts early, then run warm", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("serverless", "fn", 200)], [["c", "fn"]]),
      opts({ trafficRps: 20 }),
    );
    expect(r.summary.successRate).toBeGreaterThan(0.95);
    // Cold-start penalty (~350ms) shows up in the tail, warm p50 stays near service time.
    expect(r.summary.p99Ms).toBeGreaterThan(r.summary.p50Ms + 150);
  });

  it("serverless throttles beyond its concurrency ceiling instead of queueing", () => {
    const fn = node("serverless", "fn", 200);
    fn.data.resources.latencyMs = 200;
    const r = simulateArchitecture(doc([node("client", "c"), fn], [["c", "fn"]]), opts({ trafficRps: 1000, durationSec: 5 }));
    expect(r.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(100);
  });

  it("object storage throttles per prefix while the store idles (S3 SlowDown)", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("object-storage", "store", 200)], [["c", "store"]]),
      // ~1200 rps ceiling across prefixes; offer well above it.
      opts({ trafficRps: 3000, durationSec: 5 }),
    );
    expect(r.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(500);
    // The store's own slot ceiling (64 slots / 90ms ≈ 700 rps) plus queue
    // shedding keep most of the 3000 rps offered from completing.
    expect(r.summary.successRate).toBeGreaterThan(0.03);
    expect(r.summary.completed).toBeGreaterThan(500);
  });

  it("timeouts fail slow calls fast instead of holding slots", () => {
    const build = () =>
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      );
    const faults = [{ nodeId: "db", type: "slow" as const, fromSec: 0, toSec: 10 }];
    const withTimeout = simulateArchitecture(build(), opts({ trafficRps: 100, durationSec: 8, timeoutMs: 80, faults }));
    const withoutTimeout = simulateArchitecture(build(), opts({ trafficRps: 100, durationSec: 8, faults }));
    expect(withTimeout.summary.failureReasons["timeout"] ?? 0).toBeGreaterThan(50);
    expect(withTimeout.summary.successRate).toBeLessThan(withoutTimeout.summary.successRate);
  });

  it("retries amplify downstream attempts against a dead dependency", () => {
    const build = () =>
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      );
    const faults = [{ nodeId: "db", type: "crash" as const, fromSec: 0, toSec: 10 }];
    const noRetry = simulateArchitecture(build(), opts({ durationSec: 6, maxRetries: 0, faults }));
    const withRetry = simulateArchitecture(build(), opts({ durationSec: 6, maxRetries: 2, faults }));
    expect(byId(withRetry, "db")?.failed ?? 0).toBeGreaterThan((byId(noRetry, "db")?.failed ?? 0) * 1.8);
  });

  it("scaling a service out raises its ceiling", () => {
    const build = (replicas: number) => {
      const server = node("server", "s", 200);
      server.data.resources.replicas = replicas;
      return doc([node("client", "c"), server], [["c", "s"]]);
    };
    const one = simulateArchitecture(build(1), opts({ trafficRps: 800, durationSec: 6 }));
    const four = simulateArchitecture(build(4), opts({ trafficRps: 800, durationSec: 6 }));
    expect(four.summary.successRate).toBeGreaterThan(one.summary.successRate + 0.2);
  });
});
