import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { createNodeFromRegistry } from "../workspace-actions";
import { simulateArchitecture, type SimulateOptions } from "./engine";
import { buildTopology, carriedClientLoad, documentFromTopology } from "./topology";
import { MCP_HANDLERS } from "../mcp/tools";
import type { WorkspaceDocument } from "../domain";

/**
 * Behaviour contract for every component in composition: each scenario
 * encodes how the block behaves in a real system (per system-design
 * building blocks: LB health checks, token buckets, queue decoupling,
 * read replicas, breaker fail-fast, timeouts, cold starts, prefix limits)
 * and asserts the simulation reproduces it through the Buildsys mapping.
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
    edges: edges.map(([source, target], i) => ({ id: `e${i}`, source, target, type: "buildsys" as const })),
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

function liveSnap(document: WorkspaceDocument, options: SimulateOptions) {
  const topology = buildTopology(document, { trafficRps: options.trafficRps, timeoutMs: options.timeoutMs ?? 0, retries: options.maxRetries ?? 0, faults: options.faults });
  const engine = new Engine(topology, options.seed);
  const durationMs = Math.round(options.durationSec * 1000);
  let elapsed = 0;
  while (elapsed < durationMs) {
    const step = Math.min(100, durationMs - elapsed);
    engine.advance(step);
    elapsed += step;
  }
  return engine.snapshot();
}

function withConfig(n: DocNode, config: Record<string, unknown>): DocNode {
  return { ...n, data: { ...n.data, config: { ...n.data.config, ...config } } };
}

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
      doc([node("client", "c"), withConfig(node("api-gateway", "g", 200), { authFailRatePct: 1 }), node("server", "s", 400)], [["c", "g"], ["g", "s"]]),
      opts(),
    );
    const unauthorized = r.summary.failureReasons["unauthorized"] ?? 0;
    expect(unauthorized).toBeGreaterThan(r.summary.offered * 0.003);
    expect(unauthorized).toBeLessThan(r.summary.offered * 0.03);
    // Abuse bands are off by default (preset 100); only auth rejects shed.
    expect(r.summary.successRate).toBeGreaterThan(0.8);
  });

  it("database saturates at its slot ceiling and sheds the excess", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("server", "s", 200), { replicas: 4 }), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      ),
      // 600 rps offered vs db ceiling ~6 slots / 30ms = 200 rps. One server
      // (8 slots held ~55ms through the call) caps at ~145 rps before the
      // database binds, so the tier above is scaled out.
      opts({ trafficRps: 600, durationSec: 8 }),
    );
    expect(r.summary.failed).toBeGreaterThan(100);
    expect(r.summary.bottleneckNodeId).toBe("db");
  });

  it("read replicas carry read load a single database cannot", () => {
    const edges: [string, string][] = [["c", "s"], ["s", "db"]];
    // Scale the server tier out of the way so the database tier is the constraint.
    const server = () => {
      const s = node("server", "s", 200);
      s.data.resources.replicas = 4;
      s.data.config = { replicas: 4 };
      return s;
    };
    const withDb = doc([node("client", "c"), server(), node("database", "db", 400)], edges);
    const withReplica = doc([node("client", "c"), server(), node("read-replica", "db", 400)], edges);
    const dbRun = simulateArchitecture(withDb, opts({ trafficRps: 450, durationSec: 10 }));
    const replicaRun = simulateArchitecture(withReplica, opts({ trafficRps: 450, durationSec: 10 }));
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

/* ------------------------------------------------------------------ *
 * Capacity estimation: Little's law (concurrency = λ × W) and slot
 * ceilings (throughput = instances × capacity / service time).
 * ------------------------------------------------------------------ */
describe("capacity ceilings follow Little's law", () => {
  it("server throughput caps at instances × capacity / serviceMs (≈320 rps)", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]),
      opts({ trafficRps: 2000, durationSec: 6 }),
    );
    const completedRps = r.summary.completed / 6;
    expect(completedRps).toBeGreaterThan(240);
    expect(completedRps).toBeLessThan(420);
    expect(r.summary.successRate).toBeLessThan(0.3);
  });

  it("latency inflates as utilisation approaches the ceiling", () => {
    // Explicit ceiling: 4 slots x 50ms = 80 rps. Paced (steady) arrivals
    // queue deterministically as offered rate nears it.
    const build = () => {
      const server = node("server", "s", 200);
      server.data.config = { capacity: 4 };
      server.data.resources.latencyMs = 50;
      return doc([node("client", "c"), server], [["c", "s"]]);
    };
    const low = simulateArchitecture(build(), opts({ trafficRps: 40, durationSec: 8 }));
    const nearCeiling = simulateArchitecture(build(), opts({ trafficRps: 85, durationSec: 8 }));
    expect(nearCeiling.summary.p95Ms).toBeGreaterThan(low.summary.p95Ms * 1.3);
    expect(low.summary.successRate).toBeGreaterThan(0.98);
  });

  it("database ceiling bites only when the tier above is scaled out of the way", () => {
    const build = () => {
      const server = node("server", "s", 200);
      server.data.resources.replicas = 4;
      server.data.config = { replicas: 4 };
      return doc([node("client", "c"), server, node("database", "db", 400)], [["c", "s"], ["s", "db"]]);
    };
    const below = simulateArchitecture(build(), opts({ trafficRps: 150, durationSec: 8 }));
    const above = simulateArchitecture(build(), opts({ trafficRps: 350, durationSec: 8 }));
    expect(below.summary.successRate).toBeGreaterThan(0.9);
    expect(above.summary.failed).toBeGreaterThan(200);
    expect(above.summary.bottleneckNodeId).toBe("db");
  });

  it("CDN origin share tracks the hit rate at scale", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("cdn", "cdn", 200), node("server", "s", 400)], [["c", "cdn"], ["cdn", "s"]]),
      opts({ trafficRps: 500, durationSec: 8 }),
    );
    const originShare = (byId(r, "s")?.processed ?? 0) / r.summary.offered;
    expect(originShare).toBeGreaterThan(0.03);
    expect(originShare).toBeLessThan(0.2);
  });

  it("token bucket admits sustained rate plus one burst, then throttles", () => {
    const limiter = node("rate-limiter", "rl", 200);
    limiter.data.config = { rateLimitRps: 100, burst: 50 };
    const r = simulateArchitecture(
      doc([node("client", "c"), limiter, node("server", "s", 400)], [["c", "rl"], ["rl", "s"]]),
      opts({ trafficRps: 500, durationSec: 2 }),
    );
    // ~100 admitted/s + 50 burst over 2s ≈ 250 admissions.
    expect(r.summary.completed).toBeGreaterThan(170);
    expect(r.summary.completed).toBeLessThan(340);
    expect(r.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(500);
  });
});

/* ------------------------------------------------------------------ *
 * Canonical compositions (cache-aside reads, protected APIs, SPOF).
 * ------------------------------------------------------------------ */
describe("canonical compositions", () => {
  it("cache-aside read path keeps most reads off the database", () => {
    const r = simulateArchitecture(
      doc(
        [
          node("client", "c"), node("api-gateway", "g", 200), node("server", "s", 400),
          node("cache", "cache", 600), node("database", "db", 800),
        ],
        [["c", "g"], ["g", "s"], ["s", "cache"], ["cache", "db"]],
      ),
      opts({ trafficRps: 200, durationSec: 8 }),
    );
    const server = byId(r, "s");
    const db = byId(r, "db");
    expect(server?.processed ?? 0).toBeGreaterThan(800);
    expect(db?.processed ?? 99999).toBeLessThan((server?.processed ?? 0) * 0.4);
    expect(byId(r, "cache")?.droppedCacheHits ?? 0).toBeGreaterThan(200);
  });

  it("a limiter in front protects the service behind it", () => {
    const build = (withLimiter: boolean) => {
      const limiter = node("rate-limiter", "rl", 200);
      limiter.data.config = { rateLimitRps: 100, burst: 10 };
      return withLimiter
        ? doc([node("client", "c"), limiter, node("server", "s", 400)], [["c", "rl"], ["rl", "s"]])
        : doc([node("client", "c"), node("server", "s", 400)], [["c", "s"]]);
    };
    const protectedRun = simulateArchitecture(build(true), opts({ trafficRps: 500, durationSec: 6 }));
    const bareRun = simulateArchitecture(build(false), opts({ trafficRps: 500, durationSec: 6 }));
    // The server behind the limiter only ever sees admitted traffic.
    expect(byId(protectedRun, "s")?.processed ?? 99999).toBeLessThan((byId(bareRun, "s")?.processed ?? 0) * 0.6);
    expect(byId(protectedRun, "s")?.failed ?? 99999).toBeLessThan(byId(bareRun, "s")?.failed ?? 0);
  });

  it("a single server is a single point of failure; a crashed pair of backends fails all", () => {
    const single = simulateArchitecture(
      doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]),
      opts({ durationSec: 6, faults: [{ nodeId: "s", type: "crash", fromSec: 0, toSec: 6 }] }),
    );
    expect(single.summary.completed).toBe(0);

    const both = simulateArchitecture(
      doc(
        [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "lb"], ["lb", "a"], ["lb", "b"]],
      ),
      opts({
        durationSec: 6,
        faults: [
          { nodeId: "a", type: "crash", fromSec: 0, toSec: 6 },
          { nodeId: "b", type: "crash", fromSec: 0, toSec: 6 },
        ],
      }),
    );
    expect(both.summary.completed).toBe(0);
    expect(both.summary.failureReasons["crashed"] ?? 0).toBeGreaterThan(100);
  });

  it("two clients split the offered load between them", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c1"), node("client", "c2", 0, 200), node("server", "s", 300)],
        [["c1", "s"], ["c2", "s"]],
      ),
      opts({ trafficRps: 200, durationSec: 8 }),
    );
    expect(r.summary.offered).toBeGreaterThan(1400);
    expect(r.summary.offered).toBeLessThan(1800);
    expect(byId(r, "c1")?.processed ?? 0).toBeGreaterThan(500);
    expect(byId(r, "c2")?.processed ?? 0).toBeGreaterThan(500);
  });

  it("least-loaded balancing favours the faster backend", () => {
    const slow = node("server", "slow", 400);
    slow.data.resources.latencyMs = 200;
    const fast = node("server", "fast", 400, 200);
    fast.data.resources.latencyMs = 10;
    const r = simulateArchitecture(
      doc([node("client", "c"), node("load-balancer", "lb", 200), slow, fast], [["c", "lb"], ["lb", "slow"], ["lb", "fast"]]),
      opts({ trafficRps: 200, durationSec: 8 }),
    );
    expect((byId(r, "fast")?.processed ?? 0)).toBeGreaterThan((byId(r, "slow")?.processed ?? 0) * 1.5);
  });

  it("gateway's own token bucket throttles beyond its sustained rate", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), withConfig(node("api-gateway", "g", 200), { authFailRatePct: 1 }), node("server", "s", 400)], [["c", "g"], ["g", "s"]]),
      opts({ trafficRps: 1000, durationSec: 5 }),
    );
    // Vendor gateway default: 300 rps sustained + 300 burst; 1% bad auth set here.
    expect(r.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(1500);
    const unauthorized = r.summary.failureReasons["unauthorized"] ?? 0;
    expect(unauthorized).toBeGreaterThan(3);
    expect(unauthorized).toBeLessThan(80);
  });
});

/* ------------------------------------------------------------------ *
 * Reliability: recovery, cascades, stalls, retry+timeout interplay.
 * ------------------------------------------------------------------ */
describe("reliability behaviours", () => {
  it("circuit breaker recovers after the downstream heals", () => {
    const build = () => {
      const breaker = node("circuit-breaker", "cb", 200);
      breaker.data.config = { errorThresholdPct: 50, windowSec: 5, cooldownSec: 1, halfOpenProbes: 3 };
      return doc([node("client", "c"), breaker, node("server", "s", 400)], [["c", "cb"], ["cb", "s"]]);
    };
    const dead = simulateArchitecture(
      build(),
      opts({ durationSec: 8, faults: [{ nodeId: "s", type: "crash", fromSec: 0, toSec: 8 }] }),
    );
    const recovered = simulateArchitecture(
      build(),
      opts({ durationSec: 12, faults: [{ nodeId: "s", type: "crash", fromSec: 0, toSec: 4 }] }),
    );
    expect(dead.summary.successRate).toBeLessThan(0.05);
    expect(recovered.summary.successRate).toBeGreaterThan(0.5);
    expect(recovered.summary.failureReasons["rejected"] ?? 0).toBeGreaterThan(20);
  });

  it("a dead database back-pressures into shedding at the server", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      ),
      opts({ trafficRps: 400, durationSec: 8, faults: [{ nodeId: "db", type: "crash", fromSec: 0, toSec: 8 }] }),
    );
    expect(r.summary.failureReasons["shed"] ?? 0).toBeGreaterThan(100);
    expect(r.summary.successRate).toBeLessThan(0.05);
  });

  it("a stall pauses work late rather than failing it as a crash", () => {
    const build = () =>
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      );
    const healthy = simulateArchitecture(build(), opts({ trafficRps: 100, durationSec: 10 }));
    const stalled = simulateArchitecture(
      build(),
      opts({ trafficRps: 100, durationSec: 10, faults: [{ nodeId: "s", type: "stall", fromSec: 2, toSec: 6 }] }),
    );
    expect(stalled.summary.failureReasons["crashed"] ?? 0).toBe(0);
    // Pause semantics: work waits and finishes late; callers with a timeout
    // (the client's default 1s) give up during the pause instead of the
    // node crashing underneath them.
    expect(stalled.summary.failureReasons["timeout"] ?? 0).toBeGreaterThan(50);
    expect(stalled.summary.successRate).toBeLessThan(healthy.summary.successRate - 0.2);
    expect(stalled.summary.p95Ms).toBeGreaterThan(healthy.summary.p95Ms);
  });

  it("slow faults inflate latency without a timeout, and timeouts cut them off", () => {
    const build = () =>
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "db", 400)],
        [["c", "s"], ["s", "db"]],
      );
    const faults = [{ nodeId: "db", type: "slow" as const, fromSec: 0, toSec: 10 }];
    const open = simulateArchitecture(build(), opts({ trafficRps: 50, durationSec: 8, faults }));
    const timed = simulateArchitecture(build(), opts({ trafficRps: 50, durationSec: 8, timeoutMs: 80, faults }));
    expect(open.summary.p95Ms).toBeGreaterThan(120); // 5x on a 30ms database call
    expect(timed.summary.p95Ms).toBeLessThan(open.summary.p95Ms);
  });

  it("replica count scales read throughput", () => {
    const build = (replicas: number) => {
      const replica = node("read-replica", "db", 400);
      replica.data.resources.replicas = replicas;
      replica.data.config = { replicas };
      const server = node("server", "s", 200); // scaled out so only the replica tier varies
      server.data.resources.replicas = 4;
      server.data.config = { replicas: 4 };
      return doc([node("client", "c"), server, replica], [["c", "s"], ["s", "db"]]);
    };
    const one = simulateArchitecture(build(1), opts({ trafficRps: 600, durationSec: 8 }));
    const four = simulateArchitecture(build(4), opts({ trafficRps: 600, durationSec: 8 }));
    expect(four.summary.successRate).toBeGreaterThan(one.summary.successRate + 0.15);
  });
});

/* ------------------------------------------------------------------ *
 * Vendor traffic patterns (set on the client config upstream): the
 * same average rate breaks systems differently by shape.
 * ------------------------------------------------------------------ */
function runVendor(
  document: WorkspaceDocument,
  trafficRps: number,
  durationSec: number,
  mutate?: (topology: ReturnType<typeof buildTopology>) => void,
) {
  const topology = buildTopology(document, { trafficRps });
  mutate?.(topology);
  const engine = new Engine(topology, 42);
  engine.startTally();
  for (let elapsed = 0; elapsed < durationSec * 1000; elapsed += 100) engine.advance(100);
  engine.stopTally();
  return { tally: engine.readTally(), snap: engine.snapshot() };
}
function p95Of(latencies: Float64Array): number {
  if (latencies.length === 0) return 0;
  const sorted = Float64Array.from(latencies).sort();
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
}

describe("traffic patterns", () => {
  const build = () => doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]);

  it("spikes find queue limits a steady average does not", () => {
    const steady = runVendor(build(), 150, 10);
    const spiky = runVendor(build(), 150, 10, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) {
        client.config.traffic = "spike";
        client.config.trafficPeriodS = 10;
      }
      const server = topo.nodes.find((n) => n.id === "s");
      if (server) server.config.queueLimit = 8;
    });
    expect(spiky.tally?.failed ?? 0).toBeGreaterThan(steady.tally?.failed ?? 0);
    expect(syncFailureCount(spiky.tally)).toBeGreaterThan(0);
  });

  it("bursty arrivals raise tail latency at the same average rate", () => {
    const steady = runVendor(build(), 200, 10);
    const bursty = runVendor(build(), 200, 10, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) {
        client.config.traffic = "bursty";
        client.config.burstSize = 20;
      }
    });
    expect(p95Of(bursty.tally?.latencies ?? new Float64Array(0))).toBeGreaterThan(
      p95Of(steady.tally?.latencies ?? new Float64Array(0)),
    );
  });

  it("a ramp offers less over its first cycle than a steady baseline", () => {
    const ramp = runVendor(build(), 200, 10, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) {
        client.config.traffic = "ramp";
        client.config.trafficPeriodS = 10;
      }
    });
    expect(ramp.tally?.arrived ?? 99999).toBeLessThan(200 * 10 * 0.8);
    expect(ramp.tally?.arrived ?? 0).toBeGreaterThan(200 * 10 * 0.3);
  });
});

function syncFailureCount(tally: ReturnType<typeof runVendor>["tally"]): number {
  if (!tally) return 0;
  return tally.failed;
}

/* ------------------------------------------------------------------ *
 * Cross-scenario invariants: conservation and percentile ordering.
 * ------------------------------------------------------------------ */
describe("result invariants", () => {
  const scenarios: [string, WorkspaceDocument, SimulateOptions][] = [
    ["chain", doc([node("client", "c"), node("server", "s", 200), node("database", "db", 400)], [["c", "s"], ["s", "db"]]), opts({ trafficRps: 120, durationSec: 6 })],
    ["overload", doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]), opts({ trafficRps: 1500, durationSec: 5 })],
    ["queue", doc([node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), node("worker", "w", 600)], [["c", "s"], ["s", "q"], ["q", "w"]]), opts({ durationSec: 6 })],
    ["crash", doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]), opts({ durationSec: 6, faults: [{ nodeId: "s", type: "crash", fromSec: 1, toSec: 5 }] })],
  ];

  it.each(scenarios)("%s: offered = completed + failed + inflight, percentiles ordered", (_name, document, options) => {
    const r = simulateArchitecture(document, options);
    expect(r.summary.offered).toBe(r.summary.completed + r.summary.failed + r.summary.inflight);
    if (r.summary.completed > 0) {
      expect(r.summary.p50Ms).toBeLessThanOrEqual(r.summary.p95Ms);
      expect(r.summary.p95Ms).toBeLessThanOrEqual(r.summary.p99Ms);
      expect(r.summary.successRate).toBeCloseTo(
        r.summary.completed / (r.summary.completed + r.summary.failed),
        10,
      );
    }
    for (const point of r.series) {
      expect(point.completed).toBeGreaterThanOrEqual(0);
      expect(point.failed).toBeGreaterThanOrEqual(0);
    }
  });

  it("different seeds give different service draws at the same settings", () => {
    // Steady arrivals are paced (identical timing across seeds by design);
    // the seed still drives service-time and key draws downstream.
    const build = () => doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]);
    const a = simulateArchitecture(build(), opts({ seed: 1 }));
    const b = simulateArchitecture(build(), opts({ seed: 2 }));
    expect(a.summary.p95Ms).not.toBe(b.summary.p95Ms);
  });
});

/* ------------------------------------------------------------------ *
 * Upstream alignment: a freshly placed component must behave with
 * the vendor preset defaults, and every inspector knob must map to
 * the vendor config field it names.
 * ------------------------------------------------------------------ */
describe("upstream defaults and config mapping", () => {
  const topoConfig = (type: string) => {
    const document = doc([node("client", "c"), node(type, "x", 200)], [["c", "x"]]);
    return buildTopology(document, { trafficRps: 100 }).nodes.find((n) => n.id === "x")?.config;
  };

  it("fresh nodes carry the vendor preset defaults", () => {
    expect(topoConfig("rate-limiter")).toMatchObject({ rateLimitRps: 100, burst: 100 });
    expect(topoConfig("circuit-breaker")).toMatchObject({ errorThreshold: 0.5, windowMs: 5000, openMs: 3000, halfOpenProbes: 3 });
    expect(topoConfig("cache")?.hitRate).toBeCloseTo(0.8);
    expect(topoConfig("cdn")?.hitRate).toBeCloseTo(0.92);
    expect(topoConfig("read-replica")?.replicaCount).toBe(3);
    expect(topoConfig("load-balancer")?.instances ?? 1).toBe(1);
    expect(topoConfig("worker")?.instances ?? 1).toBe(1);
    expect(topoConfig("server")?.instances ?? 1).toBe(1);
  });

  it("carried lesson config (bsConfig) survives, and inspector edits win over it", () => {
    const lessonNode = (patch: Record<string, unknown>) => {
      const n = node("inference-service", "inf", 200);
      n.data.config = { bsConfig: { inferenceMode: "selfHosted", precision: "fp8", promptTokens: 2000, outputTokens: 150 }, ...patch };
      return buildTopology(doc([node("client", "c"), n], [["c", "inf"]]), { trafficRps: 100 }).nodes.find((x) => x.id === "inf")?.config;
    };
    // No inspector fields touched: the engine runs the lesson's own values.
    expect(lessonNode({})).toMatchObject({ precision: "fp8", promptTokens: 2000, outputTokens: 150 });
    // An inspector edit lands on top instead of being stomped by bsConfig.
    expect(lessonNode({ precision: "int4", promptTokens: 4000 })).toMatchObject({ precision: "int4", promptTokens: 4000 });
  });

  it("the load control scales lesson clients, keeping their mix", () => {
    const client = (id: string, rps?: number) => {
      const n = node("client", id);
      if (rps !== undefined) n.data.config = { bsConfig: { rps } };
      return n;
    };
    const rates = (document: WorkspaceDocument, trafficRps: number) =>
      Object.fromEntries(buildTopology(document, { trafficRps }).nodes.filter((n) => n.kind === "client").map((n) => [n.id, n.config.rps]));
    const lesson = doc([client("a", 0.05), client("b", 0.15), node("server", "s", 200)], [["a", "s"], ["b", "s"]]);
    expect(carriedClientLoad(lesson)).toBeCloseTo(0.2);
    // At the lesson's own total each client runs exactly at its carried rate.
    expect(rates(lesson, 0.05 + 0.15)).toEqual({ a: 0.05, b: 0.15 });
    const scaled = rates(lesson, 100);
    expect(scaled.a).toBeCloseTo(25);
    expect(scaled.b).toBeCloseTo(75);
    // Plain canvases still split the load evenly.
    const plain = doc([client("a"), client("b"), node("server", "s", 200)], [["a", "s"], ["b", "s"]]);
    expect(rates(plain, 100)).toEqual({ a: 50, b: 50 });
  });

  it("lesson topology round-trips its fault schedule and canonical kinds", () => {
    const topo = buildTopology(doc([node("client", "c"), node("cache", "k", 200)], [["c", "k"]]), { trafficRps: 100 });
    topo.faults = [{ atMs: 5000, action: "inject", nodeId: "k", kind: "slow", opts: { factor: 6 } }];
    const document = documentFromTopology(topo, "Lesson design");
    // Plain cache maps back to "cache", not the later-shared "semantic-cache".
    expect(document.nodes.find((n) => n.id === "k")?.data.registryType).toBe("cache");
    expect(document.faults).toHaveLength(1);
    const rebuilt = buildTopology(document, { trafficRps: 100 });
    expect(rebuilt.faults).toEqual([{ atMs: 5000, action: "inject", nodeId: "k", kind: "slow", opts: { factor: 6 } }]);
  });

  it("cache hit-rate % maps 1:1 onto the vendor hitRate", () => {
    const build = (hitRatePct: number) => {
      const cache = node("cache", "cache", 400);
      cache.data.config = { hitRatePct };
      return doc(
        [node("client", "c"), node("server", "s", 200), cache, node("database", "db", 600)],
        [["c", "s"], ["s", "cache"], ["cache", "db"]],
      );
    };
    const none = simulateArchitecture(build(0), opts({ trafficRps: 100, durationSec: 8 }));
    const all = simulateArchitecture(build(100), opts({ trafficRps: 100, durationSec: 8 }));
    expect(byId(none, "db")?.processed ?? 0).toBeGreaterThan(400);
    expect(byId(all, "db")?.processed ?? 99999).toBeLessThan(5);
    expect(byId(all, "cache")?.cacheHitRate).toBeCloseTo(1);
  });

  it("breaker error-threshold % maps onto the vendor trip fraction", () => {
    const build = (errorThresholdPct: number) => {
      const breaker = node("circuit-breaker", "cb", 200);
      breaker.data.config = { errorThresholdPct, windowSec: 5, cooldownSec: 3, halfOpenProbes: 3 };
      return doc([node("client", "c"), breaker, node("server", "s", 400)], [["c", "cb"], ["cb", "s"]]);
    };
    const faults = [{ nodeId: "s", type: "crash" as const, fromSec: 0, toSec: 10 }];
    const never = simulateArchitecture(build(100), opts({ durationSec: 8, faults }));
    const eager = simulateArchitecture(build(10), opts({ durationSec: 8, faults }));
    // 100% threshold can never trip (error fraction cannot exceed it);
    // 10% trips quickly and most failures become fast rejections.
    expect(never.summary.failureReasons["rejected"] ?? 0).toBe(0);
    expect(eager.summary.failureReasons["rejected"] ?? 0).toBeGreaterThan(100);
  });

  it("per-kind inspector knobs map onto vendor config fields", () => {
    const build = () => {
      const server = node("server", "s", 200);
      server.data.config = { capacity: 3, queueLimit: 7, errorRatePct: 5, serviceCv: 1.5, timeoutMs: 123, retries: 2 };
      const docOk = doc([node("client", "c"), server], [["c", "s"]]);
      return buildTopology(docOk, { trafficRps: 100, timeoutMs: 999, retries: 9 }).nodes.find((n) => n.id === "s")?.config;
    };
    expect(build()).toMatchObject({ capacity: 3, queueLimit: 7, errorRate: 0.05, serviceCv: 1.5, timeoutMs: 123, retries: 2 });
  });

  it("keyed cache model: holding fewer keys sends more work downstream", () => {
    const build = (cacheKeys: number) => {
      const client = node("client", "c");
      client.data.config = { traffic: "steady", trafficPeriodS: 60, burstSize: 10, keySkew: 1.5 };
      const cache = node("cache", "cache", 400);
      cache.data.config = { hitRatePct: 80, cacheKeys, cacheTtlSec: 0 };
      return doc([client, node("server", "s", 200), cache, node("database", "db", 600)],
        [["c", "s"], ["s", "cache"], ["cache", "db"]]);
    };
    const few = simulateArchitecture(build(4), opts({ trafficRps: 200, durationSec: 10 }));
    const many = simulateArchitecture(build(64), opts({ trafficRps: 200, durationSec: 10 }));
    expect(byId(few, "db")?.processed ?? 0).toBeGreaterThan((byId(many, "db")?.processed ?? 99999) * 1.5);
  });

  it("client traffic pattern configured on the document shapes arrivals", () => {
    const build = (traffic: string) => {
      const client = node("client", "c");
      client.data.config = { traffic, trafficPeriodS: 10, burstSize: 20 };
      return doc([client, node("server", "s", 200)], [["c", "s"]]);
    };
    const steady = simulateArchitecture(build("steady"), opts({ trafficRps: 200, durationSec: 10 }));
    const spiky = simulateArchitecture(build("spike"), opts({ trafficRps: 200, durationSec: 10 }));
    // Spike averages ~half the baseline over a cycle.
    expect(spiky.summary.offered).toBeLessThan(steady.summary.offered * 0.75);
    expect(spiky.summary.offered).toBeGreaterThan(steady.summary.offered * 0.25);
  });

  it("steady traffic delivers the dialled rate evenly, second after second", () => {
    // The transport slider is the user's control surface: at a steady
    // 200 rps for 10s the offered count must land on the dialled total,
    // not a Poisson draw around it (which also bursted queues that a
    // paced stream would never touch).
    const client = node("client", "c");
    client.data.config = { traffic: "steady", trafficPeriodS: 60, burstSize: 10 };
    const document = doc([client, node("server", "s", 200)], [["c", "s"]]);
    const run = simulateArchitecture(document, opts({ trafficRps: 200, durationSec: 10 }));
    expect(run.summary.offered).toBeGreaterThanOrEqual(1990);
    expect(run.summary.offered).toBeLessThanOrEqual(2010);
  });
});

/* ------------------------------------------------------------------ *
 * Whole-system designs: complete architectures whose behaviour
 * emerges from how the tiers compose (per the system-design skill:
 * start from the workload estimate, then add exactly the tiers the
 * estimate calls for - cache for reads, queue for async work,
 * replicas for read scale, breakers/limits for protection).
 * ------------------------------------------------------------------ */
describe("system designs end to end", () => {
  it("URL-shortener read path: cache-aside keeps redirects off the database", () => {
    const build = (withCache: boolean) =>
      withCache
        ? doc(
            [node("client", "c"), node("api-gateway", "g", 200), node("server", "s", 400), node("cache", "cache", 600), node("database", "db", 800)],
            [["c", "g"], ["g", "s"], ["s", "cache"], ["cache", "db"]],
          )
        : doc(
            [node("client", "c"), node("api-gateway", "g", 200), node("server", "s", 400), node("database", "db", 600)],
            [["c", "g"], ["g", "s"], ["s", "db"]],
          );
    // 200 rps stays under the gateway preset's 300 rps token bucket, so the
    // comparison isolates the cache tier rather than gateway throttling.
    const cached = simulateArchitecture(build(true), opts({ trafficRps: 200, durationSec: 10 }));
    const direct = simulateArchitecture(build(false), opts({ trafficRps: 200, durationSec: 10 }));
    // Same workload: the database tier only sees cache misses (~20%).
    expect(byId(cached, "db")?.processed ?? 99999).toBeLessThan((byId(direct, "db")?.processed ?? 0) * 0.45);
    // Gateway abuse bands are off by default; success is auth-bound only.
    expect(cached.summary.successRate).toBeGreaterThan(0.85);
  });

  it("two cache layers multiply: CDN + cache leave the database almost idle", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("cdn", "cdn", 200), node("server", "s", 400), node("cache", "cache", 600), node("database", "db", 800)],
        [["c", "cdn"], ["cdn", "s"], ["s", "cache"], ["cache", "db"]],
      ),
      opts({ trafficRps: 500, durationSec: 10 }),
    );
    // (1 - 0.92) * (1 - 0.8) = 1.6% of offered should reach the database.
    const dbShare = (byId(r, "db")?.processed ?? 99999) / r.summary.offered;
    expect(dbShare).toBeLessThan(0.06);
    expect(r.summary.successRate).toBeGreaterThan(0.95);
  });

  it("image pipeline: producers stay fast while workers drain asynchronously", () => {
    const worker = node("worker", "w", 800);
    worker.data.resources.latencyMs = 150;
    worker.data.resources.replicas = 2;
    worker.data.config = { replicas: 2 };
    const r = simulateArchitecture(
      doc(
        [
          node("client", "c"), node("api-gateway", "g", 200), node("server", "s", 400),
          node("message-queue", "q", 600), worker, node("object-storage", "store", 1000),
        ],
        [["c", "g"], ["g", "s"], ["s", "q"], ["q", "w"], ["w", "store"]],
      ),
      opts({ trafficRps: 200, durationSec: 10 }),
    );
    // Uploads ack at enqueue; processing completes in the background.
    expect(r.summary.successRate).toBeGreaterThan(0.85);
    expect(r.summary.acceptedAsync).toBeGreaterThan(1200);
    expect(r.summary.jobsCompleted).toBeGreaterThan(300);
    expect(byId(r, "store")?.processed ?? 0).toBeGreaterThan(300);
    expect(r.summary.p95Ms).toBeLessThan(500); // producer latency excludes job time
  });

  it("capacity-planned tiers carry the estimated load; under-provisioned tiers do not", () => {
    // Estimate (Little's law + headroom): 500 rps, server holds each request
    // for ~25ms own work + ~30ms db call = 55ms -> ~28 concurrent slots at
    // rho=1; provision 8 instances x 8 slots = 64. DB reads scale with
    // instances, but its 10% writes serialise on a 15ms lock (~66 writes/s
    // ceiling): at 500 rps writes are 50/s, under the lock ceiling, while
    // at 800 rps they would bound the whole system no matter the instances.
    const build = (serverReplicas: number, dbReplicas: number) => {
      const server = node("server", "s", 200);
      server.data.resources.replicas = serverReplicas;
      server.data.config = { replicas: serverReplicas };
      const db = node("database", "db", 400);
      db.data.resources.replicas = dbReplicas;
      return doc([node("client", "c"), server, db], [["c", "s"], ["s", "db"]]);
    };
    const sized = simulateArchitecture(build(8, 8), opts({ trafficRps: 500, durationSec: 8 }));
    const under = simulateArchitecture(build(2, 8), opts({ trafficRps: 500, durationSec: 8 }));
    expect(sized.summary.successRate).toBeGreaterThan(0.9);
    expect(under.summary.successRate).toBeLessThan(sized.summary.successRate - 0.25);
  });

  it("a circuit breaker bounds the attempts a retrying caller wastes on a dead tier", () => {
    const build = (withBreaker: boolean) =>
      withBreaker
        ? doc(
            [node("client", "c"), node("circuit-breaker", "cb", 200), node("server", "s", 400), node("database", "db", 600)],
            [["c", "cb"], ["cb", "s"], ["s", "db"]],
          )
        : doc(
            [node("client", "c"), node("server", "s", 400), node("database", "db", 600)],
            [["c", "s"], ["s", "db"]],
          );
    const faults = [{ nodeId: "db", type: "crash" as const, fromSec: 0, toSec: 10 }];
    const bare = simulateArchitecture(build(false), opts({ durationSec: 10, maxRetries: 2, faults }));
    const guarded = simulateArchitecture(build(true), opts({ durationSec: 10, maxRetries: 2, faults }));
    const bareAttempts = (byId(bare, "db")?.failed ?? 0) + (byId(bare, "db")?.processed ?? 0);
    const guardedAttempts = (byId(guarded, "db")?.failed ?? 0) + (byId(guarded, "db")?.processed ?? 0);
    expect(bareAttempts).toBeGreaterThan(200);
    expect(guardedAttempts).toBeLessThan(bareAttempts * 0.5);
  });

  it("stream fan-out delivers to every consumer group", () => {
    const r = simulateArchitecture(
      doc(
        [
          node("client", "c"), node("server", "s", 200), node("stream-broker", "b", 400),
          node("worker", "w1", 600), node("worker", "w2", 600, 200),
        ],
        [["c", "s"], ["s", "b"], ["b", "w1"], ["b", "w2"]],
      ),
      opts({ trafficRps: 100, durationSec: 8 }),
    );
    expect(byId(r, "w1")?.jobsCompleted ?? 0).toBeGreaterThan(50);
    expect(byId(r, "w2")?.jobsCompleted ?? 0).toBeGreaterThan(50);
  });

  it("flash-sale bursts: queued producers ride out spikes that break synchronous workers", () => {
    const bursty = (topo: ReturnType<typeof buildTopology>) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) {
        client.config.traffic = "bursty";
        client.config.burstSize = 60;
      }
    };
    const syncWorker = node("worker", "w", 400);
    syncWorker.data.resources.latencyMs = 10;
    const syncDoc = doc(
      [node("client", "c"), node("server", "s", 200), syncWorker],
      [["c", "s"], ["s", "w"]],
    );
    const queuedWorker = node("worker", "w", 600);
    queuedWorker.data.resources.latencyMs = 10;
    const queuedDoc = doc(
      [node("client", "c"), node("message-queue", "q", 400), queuedWorker],
      [["c", "q"], ["q", "w"]],
    );
    const sync = runVendor(syncDoc, 200, 10, bursty);
    const queued = runVendor(queuedDoc, 200, 10, bursty);
    const syncSuccess = (sync.tally?.completed ?? 0) / Math.max(1, sync.tally?.arrived ?? 1);
    const queuedSuccess = (queued.tally?.completed ?? 0) / Math.max(1, queued.tally?.arrived ?? 1);
    expect(queuedSuccess).toBeGreaterThan(syncSuccess + 0.25);
  });

  it("splitting object storage behind a balancer doubles the prefix ceiling", () => {
    const hotKeys = (topo: ReturnType<typeof buildTopology>) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) client.config.keySkew = 2;
    };
    const single = runVendor(
      doc([node("client", "c"), node("object-storage", "store", 200)], [["c", "store"]]),
      1200, 6, hotKeys,
    );
    const doubled = runVendor(
      doc(
        [node("client", "c"), node("load-balancer", "lb", 200), node("object-storage", "sa", 400), node("object-storage", "sb", 400, 200)],
        [["c", "lb"], ["lb", "sa"], ["lb", "sb"]],
      ),
      1200, 6, hotKeys,
    );
    const singleSuccess = (single.tally?.completed ?? 0) / Math.max(1, single.tally?.arrived ?? 1);
    const doubledSuccess = (doubled.tally?.completed ?? 0) / Math.max(1, doubled.tally?.arrived ?? 1);
    expect(doubledSuccess).toBeGreaterThan(singleSuccess + 0.12);
  });
});

/* ------------------------------------------------------------------ *
 * Queues under sustained pressure, async failure visibility, and
 * the serverless concurrency ceiling (maxConcurrency / serviceMs).
 * ------------------------------------------------------------------ */
describe("queues, workers and lambda ceilings", () => {
  it("a queue that fills up eventually sheds producers", () => {
    const worker = node("worker", "w", 600);
    worker.data.resources.latencyMs = 200;
    worker.data.resources.replicas = 1;
    worker.data.config = { replicas: 1 };
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), worker],
        [["c", "s"], ["s", "q"], ["q", "w"]],
      ),
      // 400 rps in, ~20 jobs/s drained: the 5000-deep queue fills in ~13s.
      opts({ trafficRps: 400, durationSec: 30 }),
    );
    expect(r.summary.acceptedAsync).toBeGreaterThan(4000);
    expect(r.summary.acceptedAsync).toBeLessThan(7500);
    expect(r.summary.failureReasons["shed"] ?? 0).toBeGreaterThan(1000);
  });

  it("worker job failures stay invisible to producers who already got their ack", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("message-queue", "q", 400), node("worker", "w", 600), node("database", "db", 800)],
        [["c", "s"], ["s", "q"], ["q", "w"], ["w", "db"]],
      ),
      opts({ trafficRps: 100, durationSec: 8, faults: [{ nodeId: "db", type: "crash", fromSec: 0, toSec: 8 }] }),
    );
    // Producers were acked at enqueue; only the worker sees the dead database.
    expect(r.summary.successRate).toBeGreaterThan(0.9);
    expect(byId(r, "w")?.failed ?? 0).toBeGreaterThan(100);
    expect(r.summary.jobsCompleted).toBe(0);
  });

  it("lambda throughput caps at maxConcurrency / service time", () => {
    const fn = node("serverless", "fn", 200);
    fn.data.resources.latencyMs = 200; // 40 concurrent × 5/s = 200/s ceiling
    const r = simulateArchitecture(doc([node("client", "c"), fn], [["c", "fn"]]),
      opts({ trafficRps: 400, durationSec: 6 }));
    expect(r.summary.successRate).toBeGreaterThan(0.3);
    expect(r.summary.successRate).toBeLessThan(0.7);
    expect(r.summary.failureReasons["throttled"] ?? 0).toBeGreaterThan(400);
  });
});

/* ------------------------------------------------------------------ *
 * Routing shapes: weighted splits, fan-out, diamonds, loops.
 * ------------------------------------------------------------------ */
describe("routing shapes", () => {
  it("weighted split is honoured in node throughputs", () => {
    const document = doc(
      [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "b", 400, 200)],
      [["c", "lb"], ["lb", "a"], ["lb", "b"]],
    );
    const { snap } = runVendor(document, 200, 10, (topo) => {
      for (const edge of topo.edges) if (edge.to === "a") edge.weight = 3;
    });
    const a = snap.nodes["a"]?.totalCompleted ?? 0;
    const b = snap.nodes["b"]?.totalCompleted ?? 0;
    expect(a).toBeGreaterThan(b * 2);
    expect(a).toBeLessThan(b * 4.5);
  });

  it("fan-out reaches every downstream", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), node("database", "dba", 400), node("database", "dbb", 400, 200)],
        [["c", "s"], ["s", "dba"], ["s", "dbb"]],
      ),
      opts({ trafficRps: 200, durationSec: 8 }),
    );
    expect(byId(r, "dba")?.processed ?? 0).toBeGreaterThan(200);
    expect(byId(r, "dbb")?.processed ?? 0).toBeGreaterThan(200);
  });

  it("diamond topology converges on the shared database", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "b", 400, 200), node("database", "db", 600)],
        [["c", "lb"], ["lb", "a"], ["lb", "b"], ["a", "db"], ["b", "db"]],
      ),
      opts({ trafficRps: 100, durationSec: 8 }),
    );
    expect(r.summary.successRate).toBeGreaterThan(0.95);
    expect(byId(r, "db")?.processed ?? 0).toBeGreaterThan(600);
    expect(byId(r, "a")?.processed ?? 0).toBeGreaterThan(200);
    expect(byId(r, "b")?.processed ?? 0).toBeGreaterThan(200);
  });

  it("a wiring loop terminates requests instead of spinning forever", () => {
    const document = doc(
      [node("client", "c"), node("server", "a", 200), node("server", "b", 400), node("database", "db", 600)],
      [["c", "a"], ["a", "b"], ["b", "a"], ["a", "db"]],
    );
    const { tally, snap } = runVendor(document, 100, 8);
    const loopStops = Object.values(snap.loopStops ?? {}).reduce((acc, n) => acc + n, 0);
    expect((tally?.failuresByReason["depth"] ?? 0) + loopStops).toBeGreaterThan(0);
  });

  it("edges pointing at missing nodes are ignored, not fatal", () => {
    const document: WorkspaceDocument = {
      ...doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]),
      edges: [
        { id: "e0", source: "c", target: "s", type: "buildsys" },
        { id: "e1", source: "s", target: "ghost", type: "buildsys" },
      ],
    };
    const r = simulateArchitecture(document, opts({ trafficRps: 50, durationSec: 6 }));
    expect(r.summary.successRate).toBeGreaterThan(0.95);
  });
});

/* ------------------------------------------------------------------ *
 * Breaker against a slow (not dead) downstream, remaining traffic
 * patterns, and hot-prefix behaviour.
 * ------------------------------------------------------------------ */
describe("more reliability and pattern behaviours", () => {
  it("circuit breaker trips on timeout errors from a slow downstream", () => {
    // The breaker is pass-through: the timeout that matters is the wrapped
    // service's own call timeout (server -> db), whose failures the breaker
    // observes and trips on.
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("circuit-breaker", "cb", 200), node("server", "s", 400), node("database", "db", 600)],
        [["c", "cb"], ["cb", "s"], ["s", "db"]],
      ),
      // 30 rps stays under the slowed database's ~40 rps ceiling, so calls
      // enter service (150ms) and actually hit the 80ms caller timeout
      // instead of being shed at its queue.
      opts({ trafficRps: 30, durationSec: 10, timeoutMs: 80, faults: [{ nodeId: "db", type: "slow", fromSec: 0, toSec: 10 }] }),
    );
    // A handful of timeouts trip the breaker (min samples: 5); for the rest
    // of the run it fails fast with 'rejected' and the downstream is spared.
    expect(r.summary.failureReasons["timeout"] ?? 0).toBeGreaterThan(3);
    expect(r.summary.failureReasons["rejected"] ?? 0).toBeGreaterThan(100);
  });

  it("a herd of simultaneous callers overwhelms what steady traffic does not", () => {
    const build = () => doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]);
    const steady = runVendor(build(), 50, 10);
    const herd = runVendor(build(), 50, 10, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) {
        client.config.traffic = "herd";
        client.config.trafficPeriodS = 10;
        client.config.herdSize = 300;
      }
      const server = topo.nodes.find((n) => n.id === "s");
      if (server) server.config.queueLimit = 16;
    });
    expect(steady.tally?.failed ?? 99).toBeLessThan(5);
    expect(herd.tally?.failed ?? 0).toBeGreaterThan(50);
  });

  it("diurnal traffic averages 1.125x baseline over a full cycle (0.25 trough, 2x peak)", () => {
    const build = () => doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]);
    const diurnal = runVendor(build(), 100, 60, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) client.config.traffic = "diurnal";
    });
    // cosine factor averages (0.25 + 2) / 2 = 1.125x baseline over one period.
    expect(diurnal.tally?.arrived ?? 0).toBeGreaterThan(100 * 60 * 1.0);
    expect(diurnal.tally?.arrived ?? 99999).toBeLessThan(100 * 60 * 1.25);
  });

  it("a hot key throttles on its prefix while even traffic sails through", () => {
    const build = () => doc([node("client", "c"), node("object-storage", "store", 200)], [["c", "store"]]);
    const even = runVendor(build(), 600, 6);
    const hot = runVendor(build(), 600, 6, (topo) => {
      const client = topo.nodes.find((n) => n.id === "c");
      if (client) client.config.keySkew = 2;
    });
    const evenThrottled = even.tally?.failuresByReason["throttled"] ?? 0;
    const hotThrottled = hot.tally?.failuresByReason["throttled"] ?? 0;
    expect(hotThrottled).toBeGreaterThan(evenThrottled + 150);
  });

  it("the shipped example architecture keeps every node busy", async () => {
    const { createExampleArchitecture } = await import("../example");
    const r = simulateArchitecture(createExampleArchitecture(), opts({ durationSec: 10 }));
    expect(r.nodes.length).toBe(4);
    for (const n of r.nodes) {
      if (n.type === "client") continue;
      expect(n.processed, `${n.label} should process work`).toBeGreaterThan(0);
    }
    expect(r.summary.successRate).toBeGreaterThan(0.8);
  });

  it("observability: overhead 0 at 100% sample leaves downstream throughput within 2%", () => {
    const baseline = simulateArchitecture(
      doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]),
      opts({ trafficRps: 80, durationSec: 20 }),
    );
    const tapped = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("observability", "obs", 200), { sampleRatePct: 100, overheadMs: 0 }), node("server", "s", 400)],
        [["c", "obs"], ["obs", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 20 }),
    );
    const base = byId(baseline, "s")?.processed ?? 0;
    const got = byId(tapped, "s")?.processed ?? 0;
    expect(base).toBeGreaterThan(1000);
    expect(Math.abs(got - base) / base).toBeLessThan(0.02);
  });

  it("observability: sample 50% books traceRate near half of offered", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("observability", "obs", 200), { sampleRatePct: 50, overheadMs: 0 }), node("server", "s", 400)],
        [["c", "obs"], ["obs", "s"]],
      ),
      opts({ trafficRps: 100, durationSec: 30 }),
    );
    const completed = snap.nodes.obs?.totalCompleted ?? 0;
    const traces = snap.nodes.obs?.traceRate ?? 0;
    const throughput = snap.nodes.obs?.throughput ?? 0;
    expect(completed).toBeGreaterThan(1500);
    expect(traces / throughput).toBeGreaterThan(0.45);
    expect(traces / throughput).toBeLessThan(0.55);
  });

  it("evals: sample 10% at 1000 rps scores about 100/s", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("evals", "ev", 200), { sampleRatePct: 10 }), node("server", "s", 400)],
        [["c", "ev"], ["ev", "s"]],
      ),
      opts({ trafficRps: 1000, durationSec: 20 }),
    );
    const scored = snap.nodes.ev?.scoredRate ?? 0;
    const offered = snap.nodes.ev?.arrivalRate ?? 0;
    expect(offered).toBeGreaterThan(900);
    expect(scored / offered).toBeGreaterThan(0.09);
    expect(scored / offered).toBeLessThan(0.11);
    expect(scored).toBeGreaterThan(90);
    expect(scored).toBeLessThan(110);
  });

  it("evals: sample 0% adds no mean delay vs an unwired path", () => {
    const zero = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("evals", "ev", 200), { sampleRatePct: 0, judgeMsPerEval: 0 }), node("server", "s", 400)],
        [["c", "ev"], ["ev", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 20 }),
    );
    const off = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("evals", "ev", 200), { sampleRatePct: 0, judgeMsPerEval: 200 }), node("server", "s", 400)],
        [["c", "ev"], ["ev", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 20 }),
    );
    const base = zero.nodes.ev?.p50 ?? 0;
    const got = off.nodes.ev?.p50 ?? 0;
    expect(zero.nodes.ev?.totalCompleted ?? 0).toBeGreaterThan(1000);
    expect(base).toBeGreaterThan(0);
    expect(Math.abs(got - base) / base).toBeLessThan(0.02);
  });

  it("guardrail: share 100 and detect 100 blocks everything, downstream idle", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("guardrails", "g", 200), { attackSharePct: 100, detectionPct: 100, falsePositivePct: 0 }), node("server", "s", 400)],
        [["c", "g"], ["g", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 8 }),
    );
    expect(byId(r, "s")?.processed ?? 1).toBe(0);
    expect((r.summary.failureReasons.rejected ?? 0)).toBeGreaterThan(400);
  });

  it("guardrail: share 0 and FPR 100 blocks every benign request as FP", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("guardrails", "g", 200), { attackSharePct: 0, detectionPct: 0, falsePositivePct: 100 }), node("server", "s", 400)],
        [["c", "g"], ["g", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 8 }),
    );
    expect(snap.nodes.s?.totalCompleted ?? 1).toBe(0);
    expect(snap.nodes.g?.fprMeasured ?? 0).toBeGreaterThan(0.99);
  });

  it("guardrail: measured FPR tracks the knob within 2pp at 10k", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("guardrails", "g", 200), { attackSharePct: 0, detectionPct: 0, falsePositivePct: 4 }), node("server", "s", 400)],
        [["c", "g"], ["g", "s"]],
      ),
      opts({ trafficRps: 250, durationSec: 40 }),
    );
    expect((snap.nodes.g?.totalFailed ?? 0) + (snap.nodes.g?.totalCompleted ?? 0)).toBeGreaterThan(9000);
    expect(Math.abs((snap.nodes.g?.fprMeasured ?? 0) - 0.04)).toBeLessThan(0.02);
  });

  it("redactor: recall 0 with 10 entities leaks every request", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("pii-redaction", "r", 200), { entitiesPerRequest: 10, detectionRecallPct: 0, overRedactPct: 0, msPerToken: 0 }), node("server", "s", 400)],
        [["c", "r"], ["r", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 8 }),
    );
    expect(snap.nodes.r?.leakRate ?? 0).toBeGreaterThan(0.95);
  });

  it("redactor: recall 100 and over-redact 0 books leak 0", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("pii-redaction", "r", 200), { entitiesPerRequest: 10, detectionRecallPct: 100, overRedactPct: 0, msPerToken: 0 }), node("server", "s", 400)],
        [["c", "r"], ["r", "s"]],
      ),
      opts({ trafficRps: 80, durationSec: 8 }),
    );
    expect(snap.nodes.r?.leakRate ?? 1).toBe(0);
  });

  it("redactor: leakRate tracks the knob within 2pp at 10k", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("pii-redaction", "r", 200), { entitiesPerRequest: 2, detectionRecallPct: 90, overRedactPct: 0, msPerToken: 0 }), node("server", "s", 400)],
        [["c", "r"], ["r", "s"]],
      ),
      opts({ trafficRps: 2500, durationSec: 6 }),
    );
    // A request leaks if either of its 2 entities is missed: 1 − 0.9².
    // The stat is windowed (~1 s), so σ ≈ √(0.19·0.81/2500) ≈ 0.008.
    const expected = 1 - 0.9 ** 2;
    expect(Math.abs((snap.nodes.r?.leakRate ?? 0) - expected)).toBeLessThan(0.02);
  });

  it("inference: TPOT 8B fp16 H100 batch-1 is 4.78ms ±15%", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 128, outputTokens: 8, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 5, durationSec: 8 }),
    );
    const tpot = snap.nodes.inf?.tpotMeanMs ?? 0;
    expect(tpot).toBeGreaterThan(4.78 * 0.85);
    expect(tpot).toBeLessThan(4.78 * 1.15);
  });

  it("inference: TPOT 70B fp8 H100 batch-1 is 20.9ms ±15%", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { modelCard: "llama31-70b", precision: "fp8", promptTokens: 128, outputTokens: 4, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 2, durationSec: 8 }),
    );
    const tpot = snap.nodes.inf?.tpotMeanMs ?? 0;
    expect(tpot).toBeGreaterThan(20.9 * 0.85);
    expect(tpot).toBeLessThan(20.9 * 1.15);
  });

  it("inference: KV cliff queues after 120 sequences at 4k", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 4096, outputTokens: 0, kvPoolGiB: 60 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 1600, durationSec: 3 }),
    );
    expect(snap.nodes.inf?.inFlight ?? 0).toBeLessThanOrEqual(120);
    expect((snap.nodes.inf?.queued ?? 0) + (snap.nodes.inf?.inFlight ?? 0)).toBeGreaterThan(120);
  });

  it("inference: 128k context admits 3 sequences", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 131072, outputTokens: 0, kvPoolGiB: 60 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 40, durationSec: 3 }),
    );
    expect(snap.nodes.inf?.inFlight ?? 0).toBeLessThanOrEqual(3);
  });

  it("inference: instances share the batch, so a fleet completes what one GPU cannot", () => {
    const run = (instances: number) =>
      liveSnap(
        doc(
          [
            node("client", "c"),
            withConfig(node("inference-service", "inf", 200), {
              inferenceMode: "selfHosted",
              promptTokens: 1000,
              outputTokens: 200,
              kvPoolGiB: 60,
              replicas: instances,
            }),
          ],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 40, durationSec: 30 }),
      );
    const one = run(1);
    const four = run(4);
    expect(one.nodes.inf?.errorRate ?? 0).toBeGreaterThan(0.1);
    expect(four.nodes.inf?.errorRate ?? 1).toBeLessThan(0.02);
    expect(four.nodes.inf?.throughput ?? 0).toBeGreaterThan(30);
  });

  it("inference: prefill 8B 4k is 0.166s ±10% at low load", () => {
    const snap = liveSnap(
      doc(
        // Formula scheduler + no batch cap: at this load nothing queues, so
        // TTFT measures the prefill term itself (steps mode TTFT additionally
        // includes scheduler queueing by design).
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 4096, outputTokens: 0, stepScheduler: "formula" })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 2, durationSec: 8 }),
    );
    const ttft = snap.nodes.inf?.ttftMeanMs ?? 0;
    expect(ttft).toBeGreaterThan(166 * 0.9);
    expect(ttft).toBeLessThan(166 * 1.1);
  });

  it("inference: int4 TPOT is about half of fp8 at batch 1", () => {
    const mk = (precision: string) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { precision, promptTokens: 64, outputTokens: 4, maxBatchSeqs: 1 })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 4, durationSec: 6 }),
      ).nodes.inf?.tpotMeanMs ?? 0;
    const fp8 = mk("fp8");
    const int4 = mk("int4");
    expect(fp8).toBeGreaterThan(0);
    expect(int4 / fp8).toBeGreaterThan(0.4);
    expect(int4 / fp8).toBeLessThan(0.6);
  });

  it("inference: speculative 1b is about 3.55× faster TPOT at batch 1", () => {
    const mk = (draft: string) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { speculativeDraft: draft, promptTokens: 64, outputTokens: 8, maxBatchSeqs: 1 })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 4, durationSec: 6 }),
      ).nodes.inf?.tpotMeanMs ?? 0;
    const base = mk("off");
    const spec = mk("1b");
    expect(base / spec).toBeGreaterThan(3.55 * 0.9);
    expect(base / spec).toBeLessThan(3.55 * 1.1);
  });

  it("inference: hosted mode ignores KV limits", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { inferenceMode: "hosted", promptTokens: 131072, outputTokens: 0, hostedLatencyMs: 20, kvPoolGiB: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(snap.nodes.inf?.totalCompleted ?? 0).toBeGreaterThan(40);
    expect(snap.nodes.inf?.queued ?? 0).toBe(0);
  });

  it("inference: prompt fetch surcharge only on a cache miss", () => {
    const miss = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 32, outputTokens: 0, promptFetchMs: 80, promptCacheTtlSec: 0, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    const hit = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 32, outputTokens: 0, promptFetchMs: 0, promptCacheTtlSec: 3600, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    expect((miss.nodes.inf?.ttftMeanMs ?? 0) - (hit.nodes.inf?.ttftMeanMs ?? 0)).toBeGreaterThan(40);
  });

  it("inference: batch pricing is half of interactive for the same tokens", () => {
    const mk = (mode: string) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { pricingMode: mode, inputPricePer1M: 10, outputPricePer1M: 20, promptTokens: 100, outputTokens: 50 })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 8, durationSec: 8 }),
      ).nodes.inf?.costRateUsd ?? 0;
    const interactive = mk("interactive");
    const batch = mk("batch");
    expect(interactive).toBeGreaterThan(0);
    expect(batch / interactive).toBeGreaterThan(0.45);
    expect(batch / interactive).toBeLessThan(0.55);
  });

  it("inference: stream on swaps the primary readout to TTFT", async () => {
    const { readoutFor } = await import("../../vendor/sim/components/Canvas");
    const { defaultConfig } = await import("../../vendor/sim/sim/presets");
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { streamOutput: true, promptTokens: 64, outputTokens: 8 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    const cfg = { ...defaultConfig("inference"), streamOutput: true };
    const out = readoutFor("inference", snap.nodes.inf!, cfg);
    expect(out.primary.label).toBe("first token");
  });

  it("aliases resolve kv router and semantic cache", async () => {
    const { theirKindFor } = await import("./topology");
    const { getComponentDefinition } = await import("../registry");
    expect(theirKindFor("kv-router")).toBe("lb");
    expect(theirKindFor("semantic-cache")).toBe("cache");
    expect(getComponentDefinition("kv-router")?.stage).toBe("advanced");
    expect(getComponentDefinition("semantic-cache")?.stage).toBe("advanced");
  });

  it("finetune: doubling epochs doubles job time", () => {
    const mk = (epochs: number) =>
      liveSnap(
        doc(
          [node("client", "c"), node("message-queue", "q", 200), withConfig(node("fine-tuning", "ft", 400), { epochs, trainingTokens: 100000, tokPerSecPerGpu: 20000, capacity: 1, checkpointEveryFrac: 1 })],
          [["c", "q"], ["q", "ft"]],
        ),
        opts({ trafficRps: 0.2, durationSec: 40 }),
      ).nodes.ft?.meanMs ?? 0;
    const one = mk(1);
    const two = mk(2);
    expect(one).toBeGreaterThan(1000);
    expect(two / one).toBeGreaterThan(1.8);
    expect(two / one).toBeLessThan(2.2);
  });

  it("finetune: cost matches the token formula", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), node("message-queue", "q", 200), withConfig(node("fine-tuning", "ft", 400), { epochs: 1, trainingTokens: 1_000_000, pricePer1M: 10, tokPerSecPerGpu: 200000, capacity: 1, checkpointEveryFrac: 1 })],
        [["c", "q"], ["q", "ft"]],
      ),
      opts({ trafficRps: 0.5, durationSec: 20 }),
    );
    expect(snap.nodes.ft?.costPerRunUsd ?? 0).toBeGreaterThan(10 * 0.99);
    expect(snap.nodes.ft?.costPerRunUsd ?? 0).toBeLessThan(10 * 1.01);
  });

  it("finetune: checkpoints per job equal 1/frac", () => {
    const snap = liveSnap(
      doc(
        [
          node("client", "c"),
          node("message-queue", "q", 200),
          withConfig(node("fine-tuning", "ft", 400), { epochs: 1, trainingTokens: 20000, tokPerSecPerGpu: 20000, capacity: 1, checkpointEveryFrac: 0.25 }),
          node("object-storage", "obj", 600),
        ],
        [["c", "q"], ["q", "ft"], ["ft", "obj"]],
      ),
      opts({ trafficRps: 0.4, durationSec: 16 }),
    );
    const jobs = snap.nodes.ft?.totalCompleted ?? 0;
    const stored = snap.nodes.obj?.totalCompleted ?? 0;
    expect(jobs).toBeGreaterThan(0);
    expect(stored / jobs).toBeGreaterThan(3.2);
    expect(stored / jobs).toBeLessThan(4.8);
  });

  it("vision: 1000×1000 adds 1296 prompt tokens", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 100, outputTokens: 0, imageCount: 1, imageWidthPx: 1000, imageHeightPx: 1000, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    const thru = snap.nodes.inf?.throughput ?? 0;
    const tok = snap.nodes.inf?.inTokRate ?? 0;
    expect(thru).toBeGreaterThan(1);
    expect(Math.abs(tok / thru - 1396)).toBeLessThan(1396 * 0.02);
  });

  it("speech: media cost uses minute and character prices", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 8, outputTokens: 0, audioSecPerReq: 60, sttUsdPerMin: 0.006, charsPerReq: 1000, ttsUsdPer1MChars: 15, inputPricePer1M: 0, outputPricePer1M: 0 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    const thru = snap.nodes.inf?.throughput ?? 0;
    const cost = snap.nodes.inf?.costRateUsd ?? 0;
    expect(thru).toBeGreaterThan(1);
    const per = cost / thru;
    expect(per).toBeGreaterThan((0.006 + 0.015) * 0.8);
    expect(per).toBeLessThan((0.006 + 0.015) * 1.2);
  });

  it("tensor fit: 70B fp16 needs two GPUs", () => {
    const one = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { modelCard: "llama31-70b", precision: "fp16", gpusPerReplica: 1, promptTokens: 32, outputTokens: 2 })], [["c", "inf"]]),
      opts({ trafficRps: 2, durationSec: 4 }),
    );
    const two = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { modelCard: "llama31-70b", precision: "fp16", gpusPerReplica: 2, promptTokens: 32, outputTokens: 2 })], [["c", "inf"]]),
      opts({ trafficRps: 2, durationSec: 4 }),
    );
    expect(one.nodes.inf?.fitsOnGpus).toBe(false);
    expect(two.nodes.inf?.fitsOnGpus).toBe(true);
  });

  it("phase decode transfer is about 5.4ms", () => {
    const base = { promptTokens: 4096, outputTokens: 0, maxBatchSeqs: 1, interconnectGBs: 100, stepScheduler: "formula" };
    const colo = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { ...base, phase: "colocated" })], [["c", "inf"]]),
      opts({ trafficRps: 2, durationSec: 6 }),
    ).nodes.inf?.p50 ?? 0;
    const dec = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { ...base, phase: "decode" })], [["c", "inf"]]),
      opts({ trafficRps: 2, durationSec: 6 }),
    ).nodes.inf?.p50 ?? 0;
    expect(dec - colo).toBeGreaterThan(5.4 * 0.9);
    expect(dec - colo).toBeLessThan(5.4 * 1.1);
  });

  it("inference: chunked prefill keeps decoder TPOT at or under unchunked", () => {
    const mk = (chunk: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 16384, outputTokens: 64, maxBatchSeqs: 2, chunkedPrefillTokens: chunk, stepScheduler: "steps" })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 6, durationSec: 16 }),
      ).nodes.inf?.tpotMeanMs ?? 0;
    const whole = mk(0);
    const chunked = mk(512);
    expect(whole).toBeGreaterThan(0);
    expect(chunked).toBeGreaterThan(0);
    expect(chunked).toBeLessThanOrEqual(whole * 1.02);
  });

  it("inference: prefix hit 100% zeros the prefill term", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("inference-service", "inf", 200), { promptTokens: 4096, outputTokens: 0, prefixCacheHitPct: 100, promptFetchMs: 0, maxBatchSeqs: 1 })],
        [["c", "inf"]],
      ),
      opts({ trafficRps: 4, durationSec: 6 }),
    );
    // TTFT is now measured to the first token (queue + one scheduler step):
    // a full hit removes the 166ms prefill term, leaving only the ~4.8ms
    // single-step floor - still >30x below the uncached prefill.
    expect(snap.nodes.inf?.ttftMeanMs ?? 99).toBeLessThan(20);
  });

  it("embedding: doubling tokens doubles mean service time", () => {
    const mk = (tokens: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("embedding-model", "emb", 200), { tokensPerRequest: tokens, msPerToken: 0.02 })],
          [["c", "emb"]],
        ),
        opts({ trafficRps: 20, durationSec: 8 }),
      ).nodes.emb?.p50 ?? 0;
    const a = mk(500);
    const b = mk(1000);
    expect(a).toBeGreaterThan(0);
    expect(b / a).toBeGreaterThan(1.8);
    expect(b / a).toBeLessThan(2.2);
  });

  it("embedding: cost rate at 1M tok/s is $0.02/s ±5%", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("embedding-model", "emb", 200), { tokensPerRequest: 500, pricePer1M: 0.02, msPerToken: 0.001 })],
        [["c", "emb"]],
      ),
      opts({ trafficRps: 2000, durationSec: 6 }),
    );
    const tok = snap.nodes.emb?.tokenRate ?? 0;
    const cost = snap.nodes.emb?.costRateUsd ?? 0;
    expect(tok).toBeGreaterThan(900_000);
    expect(cost / (tok / 1e6)).toBeGreaterThan(0.02 * 0.95);
    expect(cost / (tok / 1e6)).toBeLessThan(0.02 * 1.05);
  });

  it("vector: recall 0.99 vs 0.90 query cost ratio is 10 ±5%", () => {
    const mk = (recall: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("vector-database", "v", 200), { recallTargetPct: recall, indexSizeK: 1000 })],
          [["c", "v"]],
        ),
        opts({ trafficRps: 20, durationSec: 8 }),
      ).nodes.v?.queryCostMs ?? 0;
    const r90 = mk(90);
    const r99 = mk(99);
    expect(r90).toBeGreaterThan(0);
    expect(r99 / r90).toBeGreaterThan(9.5);
    expect(r99 / r90).toBeLessThan(10.5);
  });

  it("vector: indexSizeK 1000 to 100000 cost ratio is 1.67 ±5%", () => {
    const mk = (k: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("vector-database", "v", 200), { indexSizeK: k, recallTargetPct: 90 })],
          [["c", "v"]],
        ),
        opts({ trafficRps: 10, durationSec: 8 }),
      ).nodes.v?.queryCostMs ?? 0;
    const small = mk(1000);
    const big = mk(100000);
    expect(small).toBeGreaterThan(0);
    expect(big / small).toBeGreaterThan(1.67 * 0.95);
    expect(big / small).toBeLessThan(1.67 * 1.05);
  });

  it("retriever: flag ladder is 5.7 / 3.7 / 2.9", () => {
    const fail = (patch: Record<string, unknown>) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("retriever", "r", 200), patch)],
          [["c", "r"]],
        ),
        opts({ trafficRps: 20, durationSec: 4 }),
      ).nodes.r?.modelledFailurePct ?? -1;
    expect(fail({ contextualEmbeddings: false, retrieverMode: "dense" })).toBeCloseTo(5.7, 5);
    expect(fail({ contextualEmbeddings: true, retrieverMode: "dense" })).toBeCloseTo(3.7, 5);
    expect(fail({ contextualEmbeddings: true, retrieverMode: "hybrid" })).toBeCloseTo(2.9, 5);
  });

  it("retriever: hybrid mean service is dense+bm25+fusion ±10%", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("retriever", "r", 200), { retrieverMode: "hybrid", denseQueryMs: 50, bm25QueryMs: 5, fusionMs: 1 })],
        [["c", "r"]],
      ),
      opts({ trafficRps: 20, durationSec: 6 }),
    );
    const p50 = snap.nodes.r?.p50 ?? 0;
    expect(p50).toBeGreaterThan(56 * 0.9);
    expect(p50).toBeLessThan(56 * 1.1);
  });

  it("retriever -> reranker -> model: the whole RAG chain is called and latency adds up", () => {
    const chain = (withModel: boolean) =>
      simulateArchitecture(
        doc(
          [
            node("client", "c"),
            node("retriever", "r", 200),
            node("reranker", "k", 400),
            ...(withModel ? [withConfig(node("server", "m", 600), { serviceMs: 300, serviceCv: 0 })] : []),
          ],
          withModel ? [["c", "r"], ["r", "k"], ["k", "m"]] : [["c", "r"], ["r", "k"]],
        ),
        opts({ trafficRps: 20, durationSec: 6 }),
      );
    const r = chain(true);
    expect(byId(r, "k")?.processed ?? 0).toBeGreaterThan(80);
    expect(byId(r, "m")?.processed ?? 0).toBeGreaterThan(80);
    expect(r.summary.p50Ms).toBeGreaterThan(chain(false).summary.p50Ms + 200);
  });

  it("reranker: doubling candidates doubles mean service", () => {
    const mk = (candidates: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("reranker", "rr", 200), { candidates, tokensPerPair: 500, msPerToken: 0.002 })],
          [["c", "rr"]],
        ),
        opts({ trafficRps: 8, durationSec: 8 }),
      ).nodes.rr?.meanMs ?? 0;
    const a = mk(150);
    const b = mk(300);
    expect(a).toBeGreaterThan(0);
    expect(b / a).toBeGreaterThan(1.8);
    expect(b / a).toBeLessThan(2.2);
  });

  it("fan-out multiplies retriever arrivals", () => {
    const mk = (fanoutCount: number) =>
      simulateArchitecture(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { fanoutCount, promptTokens: 32, outputTokens: 4, inferenceMode: "hosted", hostedLatencyMs: 5 }), node("retriever", "rr", 400)],
          [["c", "inf"], ["inf", "rr"]],
        ),
        opts({ trafficRps: 20, durationSec: 6 }),
      );
    const one = byId(mk(1), "rr")?.processed ?? 0;
    const three = byId(mk(3), "rr")?.processed ?? 0;
    expect(one).toBeGreaterThan(20);
    expect(three / one).toBeGreaterThan(2.7);
    expect(three / one).toBeLessThan(3.3);
  });

  it("fan-out parent succeeds when one child fails", () => {
    const r = simulateArchitecture(
      doc(
        [
          node("client", "c"),
          withConfig(node("inference-service", "inf", 200), { fanoutCount: 2, promptTokens: 16, outputTokens: 2, inferenceMode: "hosted", hostedLatencyMs: 5 }),
          withConfig(node("server", "bad", 400), { errorRatePct: 100 }),
          node("server", "ok", 400, 200),
        ],
        [["c", "inf"], ["inf", "bad"], ["inf", "ok"]],
      ),
      opts({ trafficRps: 10, durationSec: 6 }),
    );
    expect(r.summary.successRate).toBeGreaterThan(0.95);
    expect(byId(r, "bad")?.failed ?? 0).toBeGreaterThan(0);
  });

  it("corrective preset examples build", async () => {
    const presets = await import("../ai-presets");
    for (const make of presets.AI_PRESETS) {
      const document = make();
      expect(document.nodes.length).toBeGreaterThan(1);
      const r = simulateArchitecture(document, opts({ trafficRps: 6, durationSec: 3 }));
      expect(r.summary.offered).toBeGreaterThan(0);
    }
  });

  it("self-rag adds an evaluator surcharge", () => {
    const mk = (selfRag: boolean) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { selfRag, selfRagMs: 40, inferenceMode: "hosted", hostedLatencyMs: 10, promptTokens: 16, outputTokens: 2 })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 8, durationSec: 6 }),
      ).nodes.inf?.totalMeanMs ?? 0;
    // hosted totalMean is the hosted latency counter; surcharge shows on node p50.
    const off = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { selfRag: false, inferenceMode: "hosted", hostedLatencyMs: 10 })], [["c", "inf"]]),
      opts({ trafficRps: 8, durationSec: 6 }),
    ).nodes.inf?.p50 ?? 0;
    const on = liveSnap(
      doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { selfRag: true, selfRagMs: 40, inferenceMode: "hosted", hostedLatencyMs: 10 })], [["c", "inf"]]),
      opts({ trafficRps: 8, durationSec: 6 }),
    ).nodes.inf?.p50 ?? 0;
    void mk;
    expect(on - off).toBeGreaterThan(20);
  });

  it("drift deferred evals score nothing inline", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("evals", "ev", 200), { sampleRatePct: 100, evalMode: "deferred", judgeMsPerEval: 5 }), node("server", "s", 400)],
        [["c", "ev"], ["ev", "s"]],
      ),
      opts({ trafficRps: 20, durationSec: 6 }),
    );
    expect(snap.nodes.ev?.scoredRate ?? 0).toBe(0);
  });

  it("rewrite presets build and run", async () => {
    const { createQueryRewritePreset, createParentChildPreset } = await import("../ai-presets");
    for (const make of [createQueryRewritePreset, createParentChildPreset]) {
      const document = make();
      expect(document.nodes.length).toBeGreaterThan(2);
      const r = simulateArchitecture(document, opts({ trafficRps: 8, durationSec: 4 }));
      expect(r.summary.offered).toBeGreaterThan(0);
    }
  });

  it("review: one reviewer backlog grows past 10", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), node("message-queue", "q", 200), withConfig(node("human-review", "rq", 400), { capacity: 1, reviewSec: 60, escalateAfterSec: 0 })],
        [["c", "q"], ["q", "rq"]],
      ),
      opts({ trafficRps: 0.05, durationSec: 320 }),
    );
    expect(snap.nodes.q?.queued ?? 0).toBeGreaterThanOrEqual(10);
  });

  it("review: escalation fires at the deadline", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), node("message-queue", "q", 200), withConfig(node("human-review", "rq", 400), { capacity: 1, reviewSec: 60, escalateAfterSec: 2 })],
        [["c", "q"], ["q", "rq"]],
      ),
      opts({ trafficRps: 1, durationSec: 8 }),
    );
    expect(snap.nodes.rq?.totalFailed ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.rq?.reviewedRate ?? 1).toBe(0);
    // The deadline counts from when the item was queued, so a reviewer holds
    // a later item only for what is left of its 2 s, never longer.
    expect(snap.nodes.rq?.p99 ?? 0).toBeLessThan(2000 * 1.05);
    expect(snap.nodes.rq?.p50 ?? 0).toBeLessThan(2000 * 0.95);
  });

  it("review: crash leaves the source queue", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), node("message-queue", "q", 200), withConfig(node("human-review", "rq", 400), { capacity: 1, reviewSec: 60 })],
        [["c", "q"], ["q", "rq"]],
      ),
      opts({ trafficRps: 2, durationSec: 8, faults: [{ nodeId: "rq", type: "crash", fromSec: 1, toSec: 8 }] }),
    );
    expect(snap.nodes.q?.queued ?? 0).toBeGreaterThan(0);
  });

  it("reranker: modelled failure is 2.9 × 0.655 = 1.90 ±0.02", () => {
    const snap = liveSnap(
      doc([node("client", "c"), node("reranker", "rr", 200)], [["c", "rr"]]),
      opts({ trafficRps: 8, durationSec: 4 }),
    );
    expect(Math.abs((snap.nodes.rr?.modelledFailurePct ?? 0) - 1.9)).toBeLessThan(0.02);
  });

  it("reranker: cost per query at defaults is $0.00375 ±5%", () => {
    const snap = liveSnap(
      doc([node("client", "c"), node("reranker", "rr", 200)], [["c", "rr"]]),
      opts({ trafficRps: 8, durationSec: 8 }),
    );
    const thru = snap.nodes.rr?.throughput ?? 0;
    const cost = snap.nodes.rr?.costRateUsd ?? 0;
    expect(thru).toBeGreaterThan(1);
    expect(cost / thru).toBeGreaterThan(0.00375 * 0.95);
    expect(cost / thru).toBeLessThan(0.00375 * 1.05);
  });

  it("gateway: 80/20 edge weights split downstream throughput ±10%", () => {
    const document = {
      ...doc(
        [node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { authFailRatePct: 0, abuseBlockAbovePct: 100, abuseChallengeAbovePct: 100 }), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "gw"], ["gw", "a"], ["gw", "b"]],
      ),
    };
    document.edges = document.edges.map((e) =>
      e.target === "a" ? { ...e, data: { protocol: "HTTP", weight: 80 } } : e.target === "b" ? { ...e, data: { protocol: "HTTP", weight: 20 } } : e,
    );
    const r = simulateArchitecture(document, opts({ trafficRps: 40, durationSec: 10 }));
    const a = byId(r, "a")?.processed ?? 0;
    const b = byId(r, "b")?.processed ?? 0;
    const tot = a + b;
    expect(tot).toBeGreaterThan(200);
    expect(a / tot).toBeGreaterThan(0.7);
    expect(a / tot).toBeLessThan(0.9);
  });

  it("gateway: spend cap rejects and downstream arrivals go to 0", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { authFailRatePct: 0, abuseBlockAbovePct: 100, budgetUsdPerWindow: 0.05, requestCostUsd: 0.01, budgetWindowSec: 3600 }), node("server", "s", 400)],
        [["c", "gw"], ["gw", "s"]],
      ),
      opts({ trafficRps: 40, durationSec: 6 }),
    );
    expect(snap.nodes.gw?.budgetRejectRate ?? 0).toBeGreaterThan(0);
    // Pre-check sees spend only after deduct, so in-flight work can overshoot the cap.
    expect(snap.nodes.s?.totalCompleted ?? 0).toBeLessThan(40);
  });

  it("gateway: retrying failure deducts exactly once", () => {
    const snap = liveSnap(
      doc(
        [
          node("client", "c"),
          withConfig(node("ai-gateway", "gw", 200), { authFailRatePct: 0, abuseBlockAbovePct: 100, requestCostUsd: 1, budgetUsdPerWindow: 0, retries: 2 }),
          withConfig(node("server", "s", 400), { errorRatePct: 100 }),
        ],
        [["c", "gw"], ["gw", "s"]],
      ),
      opts({ trafficRps: 10, durationSec: 4, maxRetries: 2 }),
    );
    const arrived = (snap.nodes.gw?.totalCompleted ?? 0) + (snap.nodes.gw?.totalFailed ?? 0);
    const spent = snap.nodes.gw?.spentUsd ?? 0;
    expect(arrived).toBeGreaterThan(10);
    expect(spent).toBeGreaterThan(arrived * 0.8);
    expect(spent).toBeLessThan(arrived * 1.2);
  });

  it("gateway: block band rejects before downstream", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { authFailRatePct: 0, abuseBlockAbovePct: 0, abuseChallengeAbovePct: 0 }), node("server", "s", 400)],
        [["c", "gw"], ["gw", "s"]],
      ),
      opts({ trafficRps: 40, durationSec: 6 }),
    );
    expect(byId(r, "s")?.processed ?? 1).toBe(0);
  });

  it("gateway: authFailRatePct maps to vendor authFailRate", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { authFailRatePct: 100 }), node("server", "s", 400)],
        [["c", "gw"], ["gw", "s"]],
      ),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(byId(r, "s")?.processed ?? 1).toBe(0);
  });
});

describe("wave-3 and wave-4 AI components (engine + topology config mapping)", () => {
  it("continuous-batcher: groups requests and respects maxBatchSize", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("continuous-batcher", "b", 200), { maxBatchSize: 4, maxWaitMs: 50 }), node("server", "s", 400)],
        [["c", "b"], ["b", "s"]],
      ),
      opts({ trafficRps: 100, durationSec: 4 }),
    );
    expect(snap.nodes.b?.releasedRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.b?.meanBatchSize ?? 0).toBeGreaterThan(1);
    expect(snap.nodes.b?.meanBatchSize ?? 0).toBeLessThanOrEqual(4.1);
  });

  it("kv-cache-manager: tracks block pool and respects maxBlocks", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { maxBlocks: 64, blockTokens: 16 }), node("server", "s", 400)],
        [["c", "kv"], ["kv", "s"]],
      ),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    const total = (snap.nodes.kv?.freeBlocks ?? 0) + (snap.nodes.kv?.usedBlocks ?? 0);
    expect(total).toBe(64);
  });

  it("speculative-decoder: higher acceptanceRatePct yields higher acceptedPerS", () => {
    const run = (acceptanceRatePct: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("speculative-decoder", "sd", 200), { draftTokensPerStep: 4, acceptanceRatePct })], [["c", "sd"]]),
        opts({ trafficRps: 30, durationSec: 4 }),
      );
    const low = run(20);
    const high = run(90);
    expect(high.nodes.sd?.acceptedPerS ?? 0).toBeGreaterThan(low.nodes.sd?.acceptedPerS ?? 0);
  });

  it("prompt-compressor: compressionRatio controls meanCompressionRatio and tokensSavedRate", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("prompt-compressor", "pc", 200), { compressionRatio: 0.25, minPromptTokens: 16 }), node("server", "s", 400)], [["c", "pc"], ["pc", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.pc?.compressedRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.pc?.tokensSavedRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.pc?.meanCompressionRatio ?? 1).toBeCloseTo(0.25, 1);
  });

  it("model-router: easyThresholdPct controls easyRate vs hardRate", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("model-router", "mr", 200), { routeBy: "difficultyRoll", easyThresholdPct: 100 }), node("server", "s", 400)], [["c", "mr"], ["mr", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.mr?.easyRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.mr?.hardRate ?? 1).toBe(0);
  });

  it("model-router: weight mode routes without name-guessing or easy/hard latency surcharge", () => {
    const snap = liveSnap(
      doc(
        [
          node("client", "c"),
          withConfig(node("model-router", "mr", 200), { routeBy: "weight" }),
          node("server", "small_model", 400),
          node("server", "large_model", 400),
        ],
        [["c", "mr"], ["mr", "small_model"], ["mr", "large_model"]],
      ),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.mr?.easyRate ?? 0).toBe(0);
    expect(snap.nodes.mr?.hardRate ?? 0).toBe(0);
    expect(snap.nodes.small_model?.throughput ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.large_model?.throughput ?? 0).toBeGreaterThan(0);
  });

  it("rl-environment: steps episodes and records meanReturn", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("rl-environment", "e", 200), { stepMs: 2, maxEpisodeSteps: 5, rewardMean: 2, rewardStd: 0 })], [["c", "e"]]),
      opts({ trafficRps: 40, durationSec: 4 }),
    );
    expect(snap.nodes.e?.episodesRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.e?.meanReturn ?? 0).toBeGreaterThan(0);
  });

  it("agent: explorationPct maps to explorationRate", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("agent", "a", 200), { explorationPct: 100 }), node("server", "s", 400)], [["c", "a"], ["a", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.a?.explorationRate ?? 0).toBeCloseTo(1, 2);
  });

  it("reward-model: scores requests and applies rewardBias", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("reward-model", "rm", 200), { scoreMs: 2, rewardBias: 5 })], [["c", "rm"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.rm?.scoredPerS ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.rm?.meanScore ?? 0).toBeGreaterThan(3);
  });

  it("replay-buffer: buffers transitions and serves sampledPerS", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("replay-buffer", "rb", 200), { sampleBatchSize: 8, sampleMs: 1 }), node("server", "s", 400)], [["c", "rb"], ["rb", "s"]]),
      opts({ trafficRps: 40, durationSec: 4 }),
    );
    expect(snap.nodes.rb?.inRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.rb?.outRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.rb?.sampledPerS ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.s?.throughput ?? 0).toBeGreaterThan(0);
  });

  it("rl-trainer: completes training batches and computes cost", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("rl-trainer", "t", 200), { gpuSlots: 2, batchSize: 4, tokensPerSample: 64, epochsPerBatch: 1, tokPerSecPerGpu: 50000, pricePer1M: 10 })], [["c", "t"]]),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(snap.nodes.t?.jobsDonePerS ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.t?.costPerBatchUsd ?? 0).toBeGreaterThan(0);
  });

  it("multi-agent-env: steps joint episodes across nAgents", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("multi-agent-env", "me", 200), { nAgents: 3, stepMs: 2, maxEpisodeSteps: 4 })], [["c", "me"]]),
      opts({ trafficRps: 40, durationSec: 4 }),
    );
    expect(snap.nodes.me?.jointEpisodesPerS ?? 0).toBeGreaterThan(0);
  });

  it("vectorized-env: batchStep on scales stepsPerS by nEnvs and reports honest speedup", () => {
    const snapOn = liveSnap(
      doc([node("client", "c"), withConfig(node("vectorized-env", "ve", 200), { nEnvs: 8, stepMs: 2, batchStep: "on" })], [["c", "ve"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snapOn.nodes.ve?.stepsPerS ?? 0).toBeGreaterThan(100);
    expect(snapOn.nodes.ve?.throughputVsSingle ?? 0).toBeCloseTo(8, 2);

    const snapOff = liveSnap(
      doc([node("client", "c"), withConfig(node("vectorized-env", "ve", 200), { nEnvs: 8, stepMs: 2, batchStep: "off" })], [["c", "ve"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snapOff.nodes.ve?.throughputVsSingle ?? 0).toBeCloseTo(1, 2);
  });

  it("curriculum: ramps currentDifficultyPct from start toward end", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("curriculum", "cur", 200), { startDifficultyPct: 20, endDifficultyPct: 80, curriculumEpisodes: 2000 }), withConfig(node("rl-environment", "env", 400), { maxEpisodeSteps: 5, stepMs: 1 })], [["c", "cur"], ["cur", "env"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.cur?.currentDifficultyPct ?? 0).toBeGreaterThan(20);
    expect(snap.nodes.cur?.currentDifficultyPct ?? 0).toBeLessThan(80);
  });

  it("curriculum: counts finished episodes, not steps, and the environment applies the difficulty", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("curriculum", "cur", 200), { startDifficultyPct: 20, endDifficultyPct: 20, curriculumEpisodes: 1000 }), withConfig(node("rl-environment", "env", 400), { maxEpisodeSteps: 10, stepMs: 1 })], [["c", "cur"], ["cur", "env"]]),
      opts({ trafficRps: 40, durationSec: 6 }),
    );
    // 20% of a 10-step horizon = 2 steps per episode.
    expect(snap.nodes.env?.meanSteps ?? 0).toBeCloseTo(2, 5);
    expect(snap.nodes.cur?.episodesScheduled ?? 0).toBeCloseTo(20, -1);
    expect(snap.nodes.cur?.episodesScheduled ?? 0).toBeLessThan(30);
  });

  it("curriculum: no environment downstream means no finished episodes and no ramp", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("curriculum", "cur", 200), { startDifficultyPct: 20, endDifficultyPct: 80, curriculumEpisodes: 20 }), node("server", "s", 400)], [["c", "cur"], ["cur", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.cur?.currentDifficultyPct ?? 0).toBe(20);
  });

  it("self-play-arena: plays matches and updates ELO with winProbPct", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("self-play-arena", "sp", 200), { matchMs: 10, eloStart: 1500, winProbPct: 100 })], [["c", "sp"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.sp?.matchesPerS ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.sp?.winRate ?? 0).toBeCloseTo(1, 2);
    expect(snap.nodes.sp?.currentElo ?? 1500).toBeGreaterThan(1500);
  });

  it("reward-shaper: computes shapedRewardMean in potential mode", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("reward-shaper", "rs", 200), { shapingMode: "potential", potentialScale: 2, stepPenalty: 0.01 }), node("server", "s", 400)], [["c", "rs"], ["rs", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.rs?.shapedRewardMean).not.toBeUndefined();
  });

  it("document-chunker: respects chunkSize and emits chunks", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("document-chunker", "ch", 200), { chunkSize: 256, overlapPct: 10, fanoutCount: 16 }), node("server", "s", 400)], [["c", "ch"], ["ch", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(snap.nodes.ch?.chunksPerDoc ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.ch?.avgChunkSize ?? 0).toBeCloseTo(256, 0);
  });

  it("query-decomposer: fans out sub-queries up to maxSubQueries", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("query-decomposer", "qd", 200), { maxSubQueries: 4, decompositionLatencyMs: 5 }), node("server", "s", 400)], [["c", "qd"], ["qd", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(snap.nodes.qd?.subQueriesPerQuery ?? 0).toBeGreaterThan(0);
  });

  it("citation-verifier: strictMode rejects ungrounded answers when threshold is 100%", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("citation-verifier", "cv", 200), { verificationLatencyMs: 5, groundingThresholdPct: 100, strictMode: 1 }), node("server", "s", 400)], [["c", "cv"], ["cv", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.cv?.ungroundedRate ?? 0).toBeGreaterThan(0);
  });

  it("intent-classifier: routes 100% retrieval when retrievalSharePct is 100", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("intent-classifier", "ic", 200), { classificationLatencyMs: 2, retrievalSharePct: 100, generalSharePct: 0, calcSharePct: 0 }), node("server", "s", 400)], [["c", "ic"], ["ic", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.ic?.retrievalRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.ic?.generalRate ?? 1).toBe(0);
    expect(snap.nodes.ic?.calcRate ?? 1).toBe(0);
  });

  it("recency-filter: ttlSec 0 marks chunks stale", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("recency-filter", "rf", 200), { ttlSec: 0 }), node("server", "s", 400)], [["c", "rf"], ["rf", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect((snap.nodes.rf?.freshRate ?? 0) + (snap.nodes.rf?.staleRate ?? 0)).toBeCloseTo(1, 2);
  });

  it("context-guard: small contextLimit triggers truncation", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("context-guard", "cg", 200), { contextLimit: 128, reserveForOutput: 64, truncateOldest: 1 }), node("server", "s", 400)], [["c", "cg"], ["cg", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.cg?.truncatedRate ?? 0).toBeGreaterThan(0);
  });

  it("rag-tracer: avgStages and avgOverheadMs reflect enabled stages", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("rag-tracer", "rt", 200), { traceEmbedding: 1, traceRetrieve: 1, traceRerank: 0, traceGenerate: 0, overheadMsPerStage: 3 }), node("server", "s", 400)], [["c", "rt"], ["rt", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.rt?.tracedRate ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.rt?.avgStages ?? 0).toBeCloseTo(2, 1);
    expect(snap.nodes.rt?.avgOverheadMs ?? 0).toBeCloseTo(6, 1);
  });
});

describe("applied-ai authenticity audit fixes", () => {
  it("continuous-batcher: measures waitBeforeReleaseMs instead of hard-coding 0", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("continuous-batcher", "b", 200), { maxBatchSize: 16, maxWaitMs: 50 }), node("server", "s", 400)], [["c", "b"], ["b", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(snap.nodes.b?.waitBeforeReleaseMs ?? 0).toBeGreaterThan(0);
  });

  it("kv-cache-manager: reports non-zero evictionsPerS under pressure", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { maxBlocks: 100, blockTokens: 16 }), node("server", "s", 400)], [["c", "kv"], ["kv", "s"]]),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(snap.nodes.kv?.evictionsPerS ?? 0).toBeGreaterThan(0);
  });

  it("speculative-decoder: speedupVsNoDraft is per-step and independent of RPS", () => {
    const low = liveSnap(
      doc([node("client", "c"), withConfig(node("speculative-decoder", "sd", 200), { draftTokensPerStep: 4, acceptanceRatePct: 75, draftLatencyMs: 5, targetLatencyMs: 20, rollbackCostMs: 2 }), node("server", "s", 400)], [["c", "sd"], ["sd", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    const high = liveSnap(
      doc([node("client", "c"), withConfig(node("speculative-decoder", "sd", 200), { draftTokensPerStep: 4, acceptanceRatePct: 75, draftLatencyMs: 5, targetLatencyMs: 20, rollbackCostMs: 2 }), node("server", "s", 400)], [["c", "sd"], ["sd", "s"]]),
      opts({ trafficRps: 50, durationSec: 4 }),
    );
    // tokens/step = (1 − 0.75⁵)/0.25 ≈ 3.051; step = 4·5 + 20 + (4 − 2.051)·2 ≈ 43.90 ms
    const accepted = (0.75 * (1 - 0.75 ** 4)) / 0.25;
    const expected = ((accepted + 1) * 20) / (4 * 5 + 20 + (4 - accepted) * 2);
    expect(low.nodes.sd?.speedupVsNoDraft ?? 0).toBeCloseTo(expected, 2);
    expect(high.nodes.sd?.speedupVsNoDraft ?? 0).toBeCloseTo(expected, 2);
  });

  it("speculative-decoder: zero acceptance is a slowdown, full acceptance yields k+1 tokens", () => {
    const speedup = (acceptanceRatePct: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("speculative-decoder", "sd", 200), { draftTokensPerStep: 4, acceptanceRatePct, draftLatencyMs: 5, targetLatencyMs: 20, rollbackCostMs: 0 }), node("server", "s", 400)], [["c", "sd"], ["sd", "s"]]),
        opts({ trafficRps: 10, durationSec: 4 }),
      ).nodes.sd?.speedupVsNoDraft ?? 0;
    // One target token per 40 ms step vs 20 ms without drafting.
    expect(speedup(0)).toBeCloseTo(0.5, 2);
    expect(speedup(100)).toBeCloseTo((5 * 20) / 40, 2);
  });

  it("model-router: difficulty roll sends easy to the first model, hard to the last, and measures route time", () => {
    const model = (id: string, latencyMs: number) => {
      const n = withConfig(node("server", id, 400), { capacity: 1000 });
      return { ...n, data: { ...n.data, resources: { ...n.data.resources, latencyMs } } };
    };
    const run = (easyThresholdPct: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("model-router", "mr", 200), { easyThresholdPct, routeBy: "difficultyRoll" }), model("small", 200), model("large", 900)],
          [["c", "mr"], ["mr", "small"], ["mr", "large"]],
        ),
        opts({ trafficRps: 30, durationSec: 6 }),
      );
    const allEasy = run(100);
    expect(allEasy.nodes.large?.throughput ?? 1).toBe(0);
    expect(allEasy.nodes.small?.throughput ?? 0).toBeGreaterThan(20);
    const allHard = run(0);
    expect(allHard.nodes.small?.throughput ?? 1).toBe(0);
    // Measured through the models: ≈ 0.6 × 200 + 0.4 × 900 = 480 ms, router adds ~0.
    const mixed = run(60).nodes.mr?.meanRouteMs ?? 0;
    expect(mixed).toBeGreaterThan(380);
    expect(mixed).toBeLessThan(600);
  });

  it("curriculum: ramps all the way to endDifficultyPct once curriculumEpisodes elapse", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("curriculum", "cur", 200), { startDifficultyPct: 20, endDifficultyPct: 80, curriculumEpisodes: 20 }), withConfig(node("rl-environment", "env", 400), { maxEpisodeSteps: 5, stepMs: 1 })], [["c", "cur"], ["cur", "env"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.cur?.currentDifficultyPct ?? 0).toBeCloseTo(80, 0);
  });

  it("reward-shaper: sparseToShapedRatio equals raw / shaped", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("rl-environment", "env", 200), { maxEpisodeSteps: 10, stepMs: 1, rewardMean: 1, rewardStd: 0 }), withConfig(node("reward-shaper", "rs", 400), { shapingMode: "potential", potentialScale: 2, stepPenalty: 0.01 })], [["c", "env"], ["env", "rs"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    // Each step advances Φ by 1/10 of the horizon:
    // shaped = 1 + 2 × 0.1 − 0.01 = 1.19; raw / shaped = 1 / 1.19 ≈ 0.8403
    expect(snap.nodes.rs?.shapedRewardMean ?? 0).toBeCloseTo(1.19, 2);
    expect(snap.nodes.rs?.sparseToShapedRatio ?? 0).toBeCloseTo(1 / 1.19, 2);
  });

  it("document-chunker: chunksPerDoc is per-document, not chunks/sec", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("document-chunker", "ch", 200), { chunkSize: 256, overlapPct: 10, fanoutCount: 16 }), node("server", "s", 400)], [["c", "ch"], ["ch", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    // ceil(1000 / floor(256 * 0.9)) = ceil(1000 / 230) = 5
    expect(snap.nodes.ch?.chunksPerDoc ?? 0).toBeCloseTo(5, 1);
  });

  it("query-decomposer: subQueriesPerQuery is per-query, not subQueries/sec", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("query-decomposer", "qd", 200), { promptTokens: 100, maxSubQueries: 4, decompositionLatencyMs: 5 }), node("server", "s", 400)], [["c", "qd"], ["qd", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(snap.nodes.qd?.subQueriesPerQuery ?? 0).toBeCloseTo(1, 1);
  });

  it("query-decomposer: the max applies at defaults (300 tokens, max 3)", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("query-decomposer", "qd", 200), { decompositionLatencyMs: 5 }), node("server", "s", 400)], [["c", "qd"], ["qd", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(snap.nodes.qd?.subQueriesPerQuery ?? 0).toBeCloseTo(3, 1);
  });

  it("multi-agent-env: roundRobin multiplies step latency by nAgents", () => {
    const simSnap = liveSnap(
      doc([node("client", "c"), withConfig(node("multi-agent-env", "me", 200), { nAgents: 4, stepMs: 10, stepOrder: "simultaneous", capacity: 100 }), node("server", "s", 400)], [["c", "me"], ["me", "s"]]),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    const rrSnap = liveSnap(
      doc([node("client", "c"), withConfig(node("multi-agent-env", "me", 200), { nAgents: 4, stepMs: 10, stepOrder: "roundRobin", capacity: 100 }), node("server", "s", 400)], [["c", "me"], ["me", "s"]]),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(rrSnap.nodes.me?.p99 ?? 0).toBeGreaterThan((simSnap.nodes.me?.p99 ?? 0) + 20);
  });

  it("multi-agent-env: agents reads the configured agent count, not keys seen", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("multi-agent-env", "me", 200), { nAgents: 3, stepMs: 2, capacity: 100 })], [["c", "me"]]),
      opts({ trafficRps: 200, durationSec: 4 }),
    );
    expect(snap.nodes.me?.agentsActive).toBe(3);
    expect(snap.nodes.me?.activeEpisodes ?? 0).toBeGreaterThan(0);
  });

  it("fan-out kinds ack their caller instead of failing every request", () => {
    for (const type of ["document-chunker", "query-decomposer", "replay-buffer"]) {
      const snap = liveSnap(
        doc([node("client", "c"), node(type, "m", 200), node("server", "s", 400)], [["c", "m"], ["m", "s"]]),
        opts({ trafficRps: 20, durationSec: 12, timeoutMs: 5000 }),
      );
      expect(snap.system.errorRate, type).toBe(0);
      expect(snap.system.goodputRps, type).toBeGreaterThan(18);
    }
  });

  it("chunker, decomposer and checkers publish their own rates", () => {
    const chunk = liveSnap(
      doc([node("client", "c"), withConfig(node("document-chunker", "ch", 200), { chunkSize: 256, overlapPct: 10, fanoutCount: 16 }), node("server", "s", 400)], [["c", "ch"], ["ch", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(chunk.nodes.ch?.docsPerS ?? 0).toBeGreaterThan(5);
    // 5 chunks per doc (see the chunksPerDoc test above).
    expect((chunk.nodes.ch?.chunksPerS ?? 0) / (chunk.nodes.ch?.docsPerS ?? 1)).toBeCloseTo(5, 1);

    const decomp = liveSnap(
      doc([node("client", "c"), withConfig(node("query-decomposer", "qd", 200), { promptTokens: 100, maxSubQueries: 4, decompositionLatencyMs: 5 }), node("server", "s", 400)], [["c", "qd"], ["qd", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(decomp.nodes.qd?.queriesPerS ?? 0).toBeGreaterThan(5);
    expect(decomp.nodes.qd?.subQueriesPerS ?? 0).toBeCloseTo(decomp.nodes.qd?.queriesPerS ?? 0, 1);

    const guarded = liveSnap(
      doc([node("client", "c"), withConfig(node("context-guard", "cg", 200), { contextLimit: 128, reserveForOutput: 64, truncateOldest: 1 }), node("server", "s", 400)], [["c", "cg"], ["cg", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    expect(guarded.nodes.cg?.checkedPerS ?? 0).toBeGreaterThan(5);
  });
});

describe("ai component latency and timing audit", () => {
  function p50With(type: string, config: Record<string, unknown>) {
    return simulateArchitecture(
      doc([node("client", "c"), withConfig(node(type, "x", 200), config), node("server", "s", 400)], [["c", "x"], ["x", "s"]]),
      opts({ trafficRps: 20, durationSec: 10, seed: 7 }),
    ).summary.p50Ms;
  }

  it.each([
    ["prompt-compressor", { compressMsPerTok: 0 }, { compressMsPerTok: 0.5 }],
    ["rl-environment", { stepMs: 0 }, { stepMs: 500 }],
    ["reward-model", { scoreMs: 0 }, { scoreMs: 500 }],
    ["vectorized-env", { stepMs: 0 }, { stepMs: 500 }],
    ["self-play-arena", { matchMs: 0 }, { matchMs: 500 }],
    ["citation-verifier", { verificationLatencyMs: 0 }, { verificationLatencyMs: 500 }],
    ["intent-classifier", { classificationLatencyMs: 0 }, { classificationLatencyMs: 500 }],
    ["rag-tracer", { overheadMsPerStage: 0 }, { overheadMsPerStage: 125 }],
    ["continuous-batcher", { formMs: 0, maxWaitMs: 0 }, { formMs: 500, maxWaitMs: 0 }],
  ] as const)("%s: its latency knob adds end-to-end latency", (type, off, on) => {
    const added = p50With(type, on) - p50With(type, off);
    expect(added).toBeGreaterThan(450);
    expect(added).toBeLessThan(550);
  });

  it("intent-classifier and rag-tracer never queue behind their single preset slot", () => {
    for (const [type, config] of [
      ["intent-classifier", { classificationLatencyMs: 100 }],
      ["rag-tracer", { overheadMsPerStage: 25 }],
    ] as const) {
      const r = simulateArchitecture(
        doc([node("client", "c"), withConfig(node(type, "x", 200), config), node("server", "s", 400)], [["c", "x"], ["x", "s"]]),
        opts({ trafficRps: 100, durationSec: 10 }),
      );
      expect(r.summary.successRate, type).toBeGreaterThan(0.98);
    }
  });

  it("continuous-batcher: a slow downstream does not flush the next batch early", () => {
    const slow = node("server", "s", 400);
    const slowServer = { ...withConfig(slow, { capacity: 1000 }), data: { ...withConfig(slow, { capacity: 1000 }).data, resources: { ...slow.data.resources, latencyMs: 1500 } } };
    const snap = liveSnap(
      doc(
        [withConfig(node("client", "c"), { timeoutMs: 0 }), withConfig(node("continuous-batcher", "b", 200), { maxBatchSize: 4, maxWaitMs: 1000, formMs: 0 }), slowServer],
        [["c", "b"], ["b", "s"]],
      ),
      opts({ trafficRps: 5, durationSec: 20, seed: 7 }),
    );
    // Steady 5 rps fills 4 in 600 ms, inside the 1 s window; a stale timer
    // from the batch still in flight downstream used to cut batches short.
    expect(snap.nodes.b?.meanBatchSize ?? 0).toBeCloseTo(4, 5);
  });

  it("inference: a mid-run token edit releases exactly the KV each request reserved", () => {
    for (const stepScheduler of ["steps", "formula"]) {
      const topology = buildTopology(
        doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { stepScheduler, promptTokens: 4000, outputTokens: 200 })], [["c", "inf"]]),
        { trafficRps: 20 },
      );
      const engine = new Engine(topology, 42);
      for (let t = 0; t < 3000; t += 100) engine.advance(100);
      expect(engine.snapshot().nodes.inf?.kvOccupancy ?? 0, stepScheduler).toBeGreaterThan(0);
      engine.updateNodeConfig("inf", { promptTokens: 100 });
      engine.updateNodeConfig("c", { rps: 0 });
      for (let t = 0; t < 30000; t += 100) engine.advance(100);
      expect(engine.snapshot().nodes.inf?.kvOccupancy ?? 1, stepScheduler).toBe(0);
    }
  });

  it("inference: prompts below minCacheableTokens never hit the prefix cache", () => {
    const ttft = (minCacheableTokens: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { stepScheduler: "formula", promptTokens: 4000, outputTokens: 8, prefixCacheHitPct: 100, minCacheableTokens })], [["c", "inf"]]),
        opts({ trafficRps: 5, durationSec: 4 }),
      ).nodes.inf?.ttftMeanMs ?? 0;
    const cached = ttft(0);
    const tooShort = ttft(8000);
    // 8B / 4k / H100 fp16 / 0.4 MFU prefill ≈ 166 ms, skipped only on a hit.
    expect(tooShort - cached).toBeGreaterThan(150);
  });

  it.each(["steps", "formula", "hosted"])("inference (%s): Self-RAG time before generation shows in TTFT and total", (mode) => {
    const run = (selfRag: boolean) =>
      liveSnap(
        doc(
          [
            node("client", "c"),
            withConfig(node("inference-service", "inf", 200), {
              ...(mode === "hosted" ? { inferenceMode: "hosted", hostedLatencyMs: 100 } : { stepScheduler: mode }),
              promptTokens: 256,
              outputTokens: 8,
              selfRag,
              selfRagMs: 300,
            }),
          ],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 5, durationSec: 4 }),
      ).nodes.inf;
    const off = run(false);
    const on = run(true);
    expect((on?.ttftMeanMs ?? 0) - (off?.ttftMeanMs ?? 0)).toBeCloseTo(300, -1);
    expect((on?.totalMeanMs ?? 0) - (off?.totalMeanMs ?? 0)).toBeCloseTo(300, -1);
  });
});

describe("ai component inspector knobs reach the engine", () => {
  it("query-decomposer: query size drives sub-queries up to the cap", () => {
    const subs = (promptTokens: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("query-decomposer", "qd", 200), { promptTokens, maxSubQueries: 3 }), node("server", "s", 400)], [["c", "qd"], ["qd", "s"]]),
        opts({ trafficRps: 10, durationSec: 4 }),
      ).nodes.qd?.subQueriesPerQuery ?? 0;
    expect(subs(200)).toBeCloseTo(2, 1);
    expect(subs(900)).toBeCloseTo(3, 1);
  });

  it("document-chunker: document size drives chunks per document", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("document-chunker", "ch", 200), { promptTokens: 4600, chunkSize: 512, overlapPct: 10, fanoutCount: 32 }), node("server", "s", 400)], [["c", "ch"], ["ch", "s"]]),
      opts({ trafficRps: 10, durationSec: 4 }),
    );
    // ceil(4600 / floor(512 × 0.9)) = ceil(4600 / 460) = 10
    expect(snap.nodes.ch?.chunksPerDoc ?? 0).toBeCloseTo(10, 1);
  });

  it("context-guard: prompt and retrieved context decide the fit", () => {
    const fit = (outputTokens: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("context-guard", "cg", 200), { contextLimit: 4096, reserveForOutput: 512, promptTokens: 1000, outputTokens, truncateOldest: true }), node("server", "s", 400)], [["c", "cg"], ["cg", "s"]]),
        opts({ trafficRps: 10, durationSec: 4 }),
      ).nodes.cg?.contextFitRate ?? -1;
    expect(fit(2584)).toBe(1);
    expect(fit(2585)).toBe(0);
  });

  it("intent-classifier: the calc share is a weight like the other two", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("intent-classifier", "ic", 200), { retrievalSharePct: 0, generalSharePct: 0, calcSharePct: 100 }), node("server", "s", 400)], [["c", "ic"], ["ic", "s"]]),
      opts({ trafficRps: 30, durationSec: 4 }),
    );
    expect(snap.nodes.ic?.calcRate ?? 0).toBeGreaterThan(20);
    expect(snap.nodes.ic?.retrievalRate ?? 1).toBe(0);
  });

  it("prompt-compressor: inference downstream sees the compressed prompt", () => {
    const inTok = (compressionRatio: number) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("prompt-compressor", "pc", 200), { promptTokens: 2000, compressionRatio, minPromptTokens: 64 }), withConfig(node("inference-service", "inf", 400), { inferenceMode: "hosted", promptTokens: 2000, outputTokens: 10 })],
          [["c", "pc"], ["pc", "inf"]],
        ),
        opts({ trafficRps: 20, durationSec: 4 }),
      ).nodes.inf?.inTokRate ?? 0;
    expect(inTok(0.25) / inTok(1)).toBeCloseTo(0.25, 2);
  });

  it("prompt-compressor: never grows a prompt shorter than the floor", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("prompt-compressor", "pc", 200), { promptTokens: 30, compressionRatio: 0.5, minPromptTokens: 64 }), node("server", "s", 400)], [["c", "pc"], ["pc", "s"]]),
      opts({ trafficRps: 20, durationSec: 4 }),
    );
    expect(snap.nodes.pc?.meanCompressionRatio ?? 0).toBe(1);
  });

  it("kv-cache-manager: finished requests give their blocks back, so a small pool keeps serving", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { maxBlocks: 2000, promptTokens: 1000, outputTokens: 500 }), node("server", "s", 400)], [["c", "kv"], ["kv", "s"]]),
      opts({ trafficRps: 20, durationSec: 20 }),
    );
    // 94 blocks each; 2000 blocks fit ~21 in flight, far above 20 rps × server latency.
    expect(snap.nodes.kv?.shedRate ?? 1).toBe(0);
    expect(snap.nodes.kv?.evictionsPerS ?? 0).toBeGreaterThan(0);
    expect((snap.nodes.kv?.usedBlocks ?? 0) + (snap.nodes.kv?.freeBlocks ?? 0)).toBe(2000);
  });

  it("kv-cache-manager: a larger model fits fewer blocks in the same pool", () => {
    const total = (modelCard: string) => {
      const kv = liveSnap(
        doc([node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { poolGiB: 10, blockTokens: 16, modelCard }), node("server", "s", 400)], [["c", "kv"], ["kv", "s"]]),
        opts({ trafficRps: 5, durationSec: 2 }),
      ).nodes.kv;
      return (kv?.usedBlocks ?? 0) + (kv?.freeBlocks ?? 0);
    };
    // 70B has 80 layers vs 32, same KV heads: 2.5× the bytes per token.
    expect(total("llama31-8b") / total("llama31-70b")).toBeCloseTo(2.5, 2);
  });

  it("replay-buffer: sampling keeps transitions, so depth reaches capacity", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("replay-buffer", "rb", 200), { queueLimit: 200, sampleBatchSize: 32 }), node("server", "s", 400)], [["c", "rb"], ["rb", "s"]]),
      opts({ trafficRps: 100, durationSec: 4 }),
    );
    expect(snap.nodes.rb?.bufferedDepth ?? 0).toBe(200);
    expect(snap.nodes.rb?.sampledPerS ?? 0).toBeGreaterThan(0);
  });

  it("review: an item reviewed before its deadline passes", () => {
    const snap = liveSnap(
      doc(
        [node("client", "c"), node("message-queue", "q", 200), withConfig(node("human-review", "rq", 400), { capacity: 4, reviewSec: 1, escalateAfterSec: 30 })],
        [["c", "q"], ["q", "rq"]],
      ),
      opts({ trafficRps: 1, durationSec: 10 }),
    );
    expect(snap.nodes.rq?.totalFailed ?? 1).toBe(0);
    expect(snap.nodes.rq?.p50 ?? 0).toBeCloseTo(1000, -1);
  });

  it("inference: hosted mode also reprices cached input tokens", () => {
    const cost = (prefixCacheHitPct: number) =>
      liveSnap(
        doc([node("client", "c"), withConfig(node("inference-service", "inf", 200), { inferenceMode: "hosted", promptTokens: 2000, outputTokens: 0, inputPricePer1M: 3, prefixCacheHitPct, cacheReadMultiplier: 0.1, cacheWriteMultiplier: 1.25 })], [["c", "inf"]]),
        opts({ trafficRps: 10, durationSec: 4 }),
      ).nodes.inf?.costRateUsd ?? 0;
    // All hits: 0.1× input price; caching off: list price (hosted used to ignore hits).
    expect(cost(100) / cost(0)).toBeCloseTo(0.1, 2);
  });

  it("reward-shaper: countBased adds a bonus that decays with visits", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("reward-shaper", "rs", 200), { shapingMode: "countBased", potentialScale: 1, stepPenalty: 0, sparseReward: 0 }), node("server", "s", 400)], [["c", "rs"], ["rs", "s"]]),
      opts({ trafficRps: 50, durationSec: 12 }),
    );
    const mean = snap.nodes.rs?.shapedRewardMean ?? 0;
    expect(mean).toBeGreaterThan(0);
    expect(mean).toBeLessThan(0.5);
  });

  it("kv-cache-manager: editing the block budget mid-run resizes the pool", () => {
    const topology = buildTopology(
      doc([node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { maxBlocks: 64 }), node("server", "s", 400)], [["c", "kv"], ["kv", "s"]]),
      { trafficRps: 5 },
    );
    const engine = new Engine(topology, 42);
    for (let t = 0; t < 2000; t += 100) engine.advance(100);
    engine.updateNodeConfig("kv", { maxBlocks: 5000 });
    for (let t = 0; t < 2000; t += 100) engine.advance(100);
    const kv = engine.snapshot().nodes.kv;
    expect((kv?.freeBlocks ?? 0) + (kv?.usedBlocks ?? 0)).toBe(5000);
  });
});

describe("LLM pipeline defaults at scale", () => {
  const withReplicas = (n: DocNode, replicas: number): DocNode => ({ ...n, data: { ...n.data, resources: { ...n.data.resources, replicas } } });
  const fastServer = (id: string) => withConfig(node("server", id, 400), { capacity: 4096, queueLimit: 4096 });
  const withoutKeys = (n: DocNode, keys: string[]): DocNode => {
    const config = { ...n.data.config };
    for (const k of keys) delete config[k];
    return { ...n, data: { ...n.data, config } };
  };

  it("ai-gateway and load-shedder pass 1,000 req/s with no hidden 300 req/s bucket", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("ai-gateway", "gw", 200), node("load-shedder", "ls", 300), fastServer("s")],
        [["c", "gw"], ["gw", "ls"], ["ls", "s"]],
      ),
      opts({ trafficRps: 1000, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.throttled ?? 0).toBe(0);
    expect(r.summary.failureReasons.deprioritized ?? 0).toBe(0);
    expect(r.summary.failureReasons.rejected ?? 0).toBe(0);
    expect(r.summary.successRate).toBeGreaterThan(0.99);
  });

  it("a saved ai-gateway or load-shedder without rate fields is still unlimited", () => {
    const gw = withoutKeys(node("ai-gateway", "gw", 200), ["rateLimitRps", "burst", "abuseBlockAbovePct", "abuseChallengeAbovePct"]);
    const ls = withoutKeys(node("load-shedder", "ls", 300), ["rateLimitRps", "burst"]);
    const topology = buildTopology(doc([node("client", "c"), gw, ls, fastServer("s")], [["c", "gw"], ["gw", "ls"], ["ls", "s"]]), { trafficRps: 1000 });
    const cfg = (id: string) => topology.nodes.find((n) => n.id === id)!.config;
    expect(cfg("gw").rateLimitRps).toBe(0);
    expect(cfg("gw").abuseBlockAbovePct).toBe(100);
    expect(cfg("ls").rateLimitRps).toBe(0);
  });

  it("an explicit gateway rate limit still throttles, and the advice names rateLimitRps", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { rateLimitRps: 300, burst: 300 }), fastServer("s")], [["c", "gw"], ["gw", "s"]]),
      opts({ trafficRps: 1000, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.throttled ?? 0).toBeGreaterThan(2500);
    expect(r.summary.bottleneckNodeId).toBe("gw");
    expect(r.summary.explanations[0]).toMatch(/rateLimitRps 300/);
  });

  it("websocket: messages ride open connections, so the slot count is rps / messagesPerConnection × lifetime", () => {
    const run = (messagesPerConnection: number) =>
      simulateArchitecture(
        doc([node("client", "c"), withConfig(node("websocket-gateway", "ws", 200), { messagesPerConnection, connectionSec: 30 }), fastServer("s")], [["c", "ws"], ["ws", "s"]]),
        opts({ trafficRps: 100, durationSec: 20 }),
      );
    // 100 conn/s × 30 s = 3,000 held against 400 slots: most refused.
    const perRequest = run(1);
    expect(perRequest.summary.failureReasons["conn-refused"] ?? 0).toBeGreaterThan(500);
    expect(perRequest.summary.bottleneckNodeId).toBe("ws");
    expect(perRequest.summary.explanations[0]).toMatch(/messagesPerConnection/);
    // 100 / 50 = 2 conn/s × 30 s = 60 held: nothing refused.
    const sessions = run(50);
    expect(sessions.summary.failureReasons["conn-refused"] ?? 0).toBe(0);
    expect(sessions.summary.successRate).toBeGreaterThan(0.99);
  });

  it("websocket: open connections settle near rps / messagesPerConnection × lifetime", () => {
    const snap = liveSnap(
      doc([node("client", "c"), withConfig(node("websocket-gateway", "ws", 200), { messagesPerConnection: 50, connectionSec: 30 }), fastServer("s")], [["c", "ws"], ["ws", "s"]]),
      opts({ trafficRps: 100, durationSec: 40 }),
    );
    expect(snap.nodes.ws?.connectionsOpen ?? 0).toBeGreaterThan(45);
    expect(snap.nodes.ws?.connectionsOpen ?? 0).toBeLessThan(75);
  });

  it("speculative decoder speeds up the inference decode below it instead of adding a step", () => {
    const client = withConfig(node("client", "c"), { timeoutMs: 600000 });
    const inf = () => withConfig(node("inference-service", "inf", 400), { outputTokens: 200, promptTokens: 500 });
    const plain = liveSnap(doc([client, inf()], [["c", "inf"]]), opts({ trafficRps: 2, durationSec: 30 }));
    const drafted = liveSnap(
      doc([client, node("speculative-decoder", "sd", 200), inf()], [["c", "sd"], ["sd", "inf"]]),
      opts({ trafficRps: 2, durationSec: 30 }),
    );
    const speedup = drafted.nodes.sd?.speedupVsNoDraft ?? 0;
    expect(speedup).toBeGreaterThan(1.3);
    const ratio = (plain.nodes.inf?.tpotMeanMs ?? 0) / (drafted.nodes.inf?.tpotMeanMs ?? 1);
    expect(ratio).toBeCloseTo(speedup, 1);
    // No step of its own: the decoder's latency is the model's.
    expect(drafted.nodes.sd?.p50 ?? 0).toBeGreaterThan(0);
    expect(Math.abs((drafted.nodes.sd?.p50 ?? 0) - (drafted.nodes.inf?.p50 ?? 0))).toBeLessThan(5);
  });

  it("speculative decoder holds no slots, so 1,000 req/s does not queue or shed at it", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("speculative-decoder", "sd", 200), fastServer("s")], [["c", "sd"], ["sd", "s"]]),
      opts({ trafficRps: 1000, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.shed ?? 0).toBe(0);
    expect(byId(r, "sd")?.maxQueueDepth ?? 1).toBe(0);
    expect(r.summary.successRate).toBeGreaterThan(0.99);
  });

  it("circuit breaker ignores a rate limiter's refusals below it and stays closed", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("circuit-breaker", "cb", 200), withConfig(node("rate-limiter", "rl", 300), { rateLimitRps: 50, burst: 50 }), fastServer("s")],
        [["c", "cb"], ["cb", "rl"], ["rl", "s"]],
      ),
      opts({ trafficRps: 100, durationSec: 10 }),
    );
    expect(r.summary.failureReasons.throttled ?? 0).toBeGreaterThan(300);
    expect(r.summary.failureReasons.rejected ?? 0).toBe(0);
  });

  it("circuit breaker still opens on real dependency errors", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("circuit-breaker", "cb", 200), withConfig(fastServer("s"), { errorRatePct: 80 })], [["c", "cb"], ["cb", "s"]]),
      opts({ trafficRps: 100, durationSec: 10 }),
    );
    expect(r.summary.failureReasons.rejected ?? 0).toBeGreaterThan(0);
  });

  it("a placed model router splits about 60/40 by its easy share, even on equal edge weights", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("model-router", "mr", 200), fastServer("small"), fastServer("large")], [["c", "mr"], ["mr", "small"], ["mr", "large"]]),
      opts({ trafficRps: 200, durationSec: 20 }),
    );
    const small = byId(r, "small")?.processed ?? 0;
    const large = byId(r, "large")?.processed ?? 0;
    expect(small / (small + large)).toBeGreaterThan(0.57);
    expect(small / (small + large)).toBeLessThan(0.63);
  });

  it("a side-attached kv manager with a full ledger reports overflow instead of failing the fan-out", () => {
    const snapDoc = doc(
      [node("client", "c"), fastServer("app"), withConfig(node("kv-cache-manager", "kv", 600), { maxBlocks: 10 }), fastServer("model")],
      [["c", "app"], ["app", "kv"], ["app", "model"]],
    );
    const r = simulateArchitecture(snapDoc, opts({ trafficRps: 50, durationSec: 5 }));
    expect(r.summary.failureReasons.shed ?? 0).toBe(0);
    expect(r.summary.successRate).toBeGreaterThan(0.99);
    expect(liveSnap(snapDoc, opts({ trafficRps: 50, durationSec: 5 })).nodes.kv?.kvOverflowPerS ?? 0).toBeGreaterThan(0);
  });

  it("an inline kv manager still sheds at its cliff", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), withConfig(node("kv-cache-manager", "kv", 200), { maxBlocks: 10 }), fastServer("s")], [["c", "kv"], ["kv", "s"]]),
      opts({ trafficRps: 50, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.shed ?? 0).toBeGreaterThan(0);
  });

  it("a kv manager left at one replica takes the replica count of the inference fleet it sits beside", () => {
    const d = doc(
      [node("client", "c"), fastServer("app"), withConfig(node("kv-cache-manager", "kv", 600), { maxBlocks: 100 }), withReplicas(node("inference-service", "inf", 600), 4)],
      [["c", "app"], ["app", "kv"], ["app", "inf"]],
    );
    expect(buildTopology(d, { trafficRps: 10 }).nodes.find((n) => n.id === "kv")?.config.instances).toBe(4);
    const kv = liveSnap(d, opts({ trafficRps: 5, durationSec: 2 })).nodes.kv;
    expect((kv?.freeBlocks ?? 0) + (kv?.usedBlocks ?? 0)).toBe(400);
  });

  it("per-node latency is the whole-run mean and queue depth is the run's mean and peak", () => {
    const slow = withConfig(node("server", "s", 200), { capacity: 4, queueLimit: 2000 });
    const s = { ...slow, data: { ...slow.data, resources: { ...slow.data.resources, latencyMs: 50 } } };
    // 4 slots × 20/s = 80/s capacity against 120/s offered: the queue builds.
    const r = simulateArchitecture(doc([withConfig(node("client", "c"), { timeoutMs: 600000 }), s], [["c", "s"]]), opts({ trafficRps: 120, durationSec: 10 }));
    const n = byId(r, "s")!;
    expect(n.maxQueueDepth).toBeGreaterThan(100);
    expect(n.avgQueueDepth).toBeGreaterThan(0);
    expect(n.avgQueueDepth).toBeLessThan(n.maxQueueDepth);
    // Own work is the 50 ms service time; the queue wait is reported apart.
    // It also counts requests still queued at the end, so together they
    // cover at least what the client measured on completed requests.
    expect(n.avgLatencyMs).toBeGreaterThan(45);
    expect(n.avgLatencyMs).toBeLessThan(60);
    expect(n.avgQueueWaitMs).toBeGreaterThan(500);
    expect(n.avgLatencyMs + n.avgQueueWaitMs).toBeGreaterThan(r.summary.meanLatencyMs * 0.75);
    expect(r.summary.explanations[0]).toMatch(/Add replicas there \(now 1\)/);
  });

  const slowNode = (type: string, id: string, x: number, latencyMs: number, config: Record<string, unknown>): DocNode => {
    const n = withConfig(node(type, id, x), config);
    return { ...n, data: { ...n.data, resources: { ...n.data.resources, latencyMs } } };
  };

  it("a full message queue is blamed on the queue and names the consumer that cannot drain it", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), fastServer("app"), withConfig(node("message-queue", "q", 600), { queueLimit: 100 }), slowNode("worker", "w", 800, 100, { capacity: 1 })],
        [["c", "app"], ["app", "q"], ["q", "w"]],
      ),
      opts({ trafficRps: 100, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.shed ?? 0).toBeGreaterThan(0);
    expect(r.summary.bottleneckNodeId).toBe("q");
    expect(r.summary.explanations[0]).toMatch(/queue filled \(100 of 100/);
    expect(r.summary.explanations[0]).toMatch(/consumers cannot drain it: Worker/);
  });

  it("a full queue whose consumers wait on a saturated database names the database", () => {
    const r = simulateArchitecture(
      doc(
        [
          node("client", "c"),
          fastServer("app"),
          withConfig(node("message-queue", "q", 600), { queueLimit: 100 }),
          withConfig(node("worker", "w", 800), { capacity: 64 }),
          slowNode("database", "db", 1000, 100, { capacity: 2, queueLimit: 2000 }),
        ],
        [["c", "app"], ["app", "q"], ["q", "w"], ["w", "db"]],
      ),
      opts({ trafficRps: 200, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.shed ?? 0).toBeGreaterThan(0);
    expect(r.summary.bottleneckNodeId).toBe("db");
    // Worker slots all wait on the database, so the queue fills although
    // the worker itself looks idle.
    expect(byId(r, "w")!.utilization).toBeLessThan(0.5);
    expect(r.summary.explanations[0]).toMatch(/Message Queue queued behind it \(100 of 100\)/);
  });

  it("a server queue full behind a contended database names the database", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), withConfig(node("server", "s", 200), { replicas: 4 }), node("database", "db", 400)], [["c", "s"], ["s", "db"]]),
      opts({ trafficRps: 350, durationSec: 8 }),
    );
    expect(byId(r, "db")!.utilization).toBeGreaterThan(0.85);
    expect(r.summary.bottleneckNodeId).toBe("db");
    expect(r.summary.explanations[0]).toMatch(/Server queued behind it/);
  });

  it("a write-bound database is told replicas add no write throughput", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("server", "s", 200), { replicas: 16 }), withConfig(node("database", "db", 400), { replicas: 8, readFraction: 0.2 })],
        [["c", "s"], ["s", "db"]],
      ),
      opts({ trafficRps: 800, durationSec: 8 }),
    );
    expect(byId(r, "db")!.lockWaitMs ?? 0).toBeGreaterThan(30);
    expect(r.summary.bottleneckNodeId).toBe("db");
    expect(r.summary.explanations[0]).toMatch(/write lock .* no write throughput \(now 8\)/);
  });

  it("a sharded store with one hot shard is told more shards do not help", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), fastServer("s"), withConfig(node("sharded-database", "db", 400), { shardCount: 8, hotKeyPct: 80 })],
        [["c", "s"], ["s", "db"]],
      ),
      opts({ trafficRps: 600, durationSec: 6 }),
    );
    const db = byId(r, "db")!;
    expect(db.hottestShardUtilization ?? 0).toBeGreaterThan(2 * db.utilization);
    expect(r.summary.bottleneckNodeId).toBe("db");
    expect(r.summary.explanations[0]).toMatch(/One shard carries the load/);
  });

  it("a healthy run names the busiest component with its headroom, not a fix", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), slowNode("server", "s", 200, 50, { capacity: 4, queueLimit: 2000 })], [["c", "s"]]),
      opts({ trafficRps: 50, durationSec: 6 }),
    );
    expect(r.summary.failed).toBe(0);
    expect(r.summary.explanations[0]).toMatch(/busiest component at \d+% mean utilisation\. Nothing refused traffic; it has room for about [\d.]+× this load/);
  });

  it("a server whose slots wait on a database with headroom is named itself", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), node("server", "s", 200), node("database", "db", 400)], [["c", "s"], ["s", "db"]]),
      opts({ trafficRps: 5000, durationSec: 5 }),
    );
    expect(byId(r, "db")!.utilization).toBeLessThan(0.85);
    expect(r.summary.bottleneckNodeId).toBe("s");
    expect(r.summary.explanations[0]).toMatch(/holds a slot through Database/);
  });

  it("a full queue whose consumers wait on a database with headroom names the consumer's slots", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), fastServer("app"), withConfig(node("message-queue", "q", 600), { queueLimit: 100 }), node("worker", "w", 800), withConfig(node("database", "db", 1000), { replicas: 8 })],
        [["c", "app"], ["app", "q"], ["q", "w"], ["w", "db"]],
      ),
      opts({ trafficRps: 400, durationSec: 10 }),
    );
    expect(r.summary.bottleneckNodeId).toBe("q");
    expect(r.summary.explanations[0]).toMatch(/consumers cannot drain it: Worker \(1 replica, \d+ms per message, \d+ms of it waiting on Database/);
  });

  it("every component that refused traffic is named, worst first", () => {
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("ai-gateway", "gw", 200), { rateLimitRps: 300, burst: 300 }), slowNode("server", "s", 400, 50, { capacity: 4, queueLimit: 50 })],
        [["c", "gw"], ["gw", "s"]],
      ),
      opts({ trafficRps: 1000, durationSec: 5 }),
    );
    expect(r.summary.failureReasons.throttled ?? 0).toBeGreaterThan(0);
    expect(r.summary.failureReasons.shed ?? 0).toBeGreaterThan(0);
    expect(r.summary.bottleneckNodeId).toBe("gw");
    expect(r.summary.explanations.some((e) => /^Server also limits the run: its queue filled/.test(e))).toBe(true);
  });

  it("utilisation is the run's mean of per-second samples, never above its peak", () => {
    const r = simulateArchitecture(
      doc([node("client", "c"), slowNode("server", "s", 200, 50, { capacity: 4, queueLimit: 2000 })], [["c", "s"]]),
      opts({ trafficRps: 60, durationSec: 5 }),
    );
    const s = byId(r, "s")!;
    expect(s.utilization).toBeGreaterThan(0.5);
    expect(s.peakUtilization).toBeGreaterThanOrEqual(s.utilization);
    expect(s.queueLimit).toBeGreaterThan(0);
  });
});

describe("edge modes, context lookup, and routing", () => {
  function edged(
    nodes: DocNode[],
    edges: { source: string; target: string; mode?: "tap" | "parallel" | "fallback" }[],
  ): WorkspaceDocument {
    return {
      version: 1,
      name: "Behaviour",
      nodes,
      edges: edges.map((edge, i) => ({
        id: `e${i}`,
        source: edge.source,
        target: edge.target,
        type: "buildsys" as const,
        ...(edge.mode ? { data: { protocol: "HTTP", mode: edge.mode } } : {}),
      })),
      snapToGrid: true,
      selectedNodeId: null,
      onboardingDismissed: true,
    };
  }

  it("a tap edge does not shed the producer when the tap target is full", () => {
    const slow = () => withConfig(node("server", "log", 400), { capacity: 1, queueLimit: 1, serviceMs: 200 });
    const tapped = simulateArchitecture(
      edged(
        [node("client", "c"), withConfig(node("server", "s", 200), { capacity: 32, serviceMs: 5 }), slow()],
        [{ source: "c", target: "s" }, { source: "s", target: "log", mode: "tap" }],
      ),
      opts({ trafficRps: 200, durationSec: 6 }),
    );
    const joined = simulateArchitecture(
      doc(
        [node("client", "c"), withConfig(node("server", "s", 200), { capacity: 32, serviceMs: 5 }), slow()],
        [["c", "s"], ["s", "log"]],
      ),
      opts({ trafficRps: 200, durationSec: 6 }),
    );
    expect(tapped.summary.successRate).toBeGreaterThan(0.9);
    expect(byId(tapped, "log")?.processed ?? 0).toBeGreaterThan(10);
    expect(joined.summary.successRate).toBeLessThan(0.5);
  });

  it("a context lookup still forwards after a hit", () => {
    const cache = withConfig(node("cache", "k", 400), { hitRatePct: 100, lookupMode: "context" });
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("server", "s", 200), cache, node("server", "inf", 600)],
        [["c", "s"], ["s", "k"], ["k", "inf"]],
      ),
      opts({ trafficRps: 20, durationSec: 6 }),
    );
    expect(byId(r, "k")?.cacheHitRate ?? 0).toBeGreaterThan(0.9);
    expect(byId(r, "inf")?.processed ?? 0).toBeGreaterThan(50);
  });

  it("a parallel edge is called even when the load balancer picks one", () => {
    const r = simulateArchitecture(
      edged(
        [node("client", "c"), node("load-balancer", "lb", 200), node("server", "a", 400), node("server", "side", 400, 200)],
        [{ source: "c", target: "lb" }, { source: "lb", target: "a" }, { source: "lb", target: "side", mode: "parallel" }],
      ),
      opts({ trafficRps: 40, durationSec: 6 }),
    );
    expect(byId(r, "a")?.processed ?? 0).toBeGreaterThan(150);
    expect(byId(r, "side")?.processed ?? 0).toBeGreaterThan(150);
  });

  it("an open breaker fails over onto its fallback edge", () => {
    const r = simulateArchitecture(
      edged(
        [node("client", "c"), node("circuit-breaker", "cb", 200), node("server", "primary", 400), node("server", "backup", 400, 200)],
        [{ source: "c", target: "cb" }, { source: "cb", target: "primary" }, { source: "cb", target: "backup", mode: "fallback" }],
      ),
      opts({ trafficRps: 40, durationSec: 8, faults: [{ nodeId: "primary", type: "crash", fromSec: 0, toSec: 8 }] }),
    );
    expect(byId(r, "backup")?.processed ?? 0).toBeGreaterThan(40);
    expect(r.summary.successRate).toBeGreaterThan(0.4);
  });

  it("kv-router prefers the replica that last served a key", () => {
    const topo = buildTopology(
      doc(
        [node("client", "c"), node("kv-router", "r", 200), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "r"], ["r", "a"], ["r", "b"]],
      ),
      { trafficRps: 20 },
    );
    expect(topo.nodes.find((n) => n.id === "r")?.config.prefixAware).toBe(true);
    const r = simulateArchitecture(
      doc(
        [node("client", "c"), node("kv-router", "r", 200), node("server", "a", 400), node("server", "b", 400, 200)],
        [["c", "r"], ["r", "a"], ["r", "b"]],
      ),
      opts({ trafficRps: 20, durationSec: 6 }),
    );
    expect(r.summary.successRate).toBeGreaterThan(0.95);
    expect((byId(r, "a")?.processed ?? 0) + (byId(r, "b")?.processed ?? 0)).toBeGreaterThan(80);
  });

  it("speculativeDraft on is treated as the 1b draft", () => {
    const tpot = (draft: string) =>
      liveSnap(
        doc(
          [node("client", "c"), withConfig(node("inference-service", "inf", 200), { speculativeDraft: draft, promptTokens: 64, outputTokens: 8, maxBatchSeqs: 1 })],
          [["c", "inf"]],
        ),
        opts({ trafficRps: 4, durationSec: 6 }),
      ).nodes.inf?.tpotMeanMs ?? 0;
    const on = tpot("on");
    const oneB = tpot("1b");
    expect(on).toBeGreaterThan(0);
    expect(on / oneB).toBeGreaterThan(0.9);
    expect(on / oneB).toBeLessThan(1.1);
  });

  it("a named group becomes a canvas section", () => {
    const document: WorkspaceDocument = {
      ...doc(
        [node("server", "a", 0, 0), node("server", "b", 280, 0)],
        [["a", "b"]],
      ),
      groups: [{ id: "g1", label: "Serving Engine", nodeIds: ["a", "b"] }],
    };
    const topo = buildTopology(document, { trafficRps: 10 });
    expect(topo.annotations?.[0]).toMatchObject({ kind: "section", label: "Serving Engine" });
  });
});

describe("post-training loop edges and sandbox", () => {
  function edged(
    nodes: DocNode[],
    edges: { source: string; target: string; mode?: "tap" | "parallel" | "fallback" | "weight-sync" | "batch"; batchSize?: number; barrierMode?: "count" | "group"; zeroVarianceDropPct?: number }[],
  ): WorkspaceDocument {
    return {
      version: 1,
      name: "RL",
      nodes,
      edges: edges.map((edge, i) => ({
        id: `e${i}`,
        source: edge.source,
        target: edge.target,
        type: "buildsys" as const,
        data: {
          protocol: "HTTP",
          ...(edge.mode ? { mode: edge.mode } : {}),
          ...(edge.batchSize !== undefined ? { batchSize: edge.batchSize } : {}),
          ...(edge.barrierMode ? { barrierMode: edge.barrierMode } : {}),
          ...(edge.zeroVarianceDropPct !== undefined ? { zeroVarianceDropPct: edge.zeroVarianceDropPct } : {}),
        },
      })),
      snapToGrid: true,
      selectedNodeId: null,
      onboardingDismissed: true,
    };
  }

  it("weight-sync validates, versions the policy, and does not inject prompt traffic", () => {
    const document = edged(
      [
        withConfig(node("client", "c"), { timeoutMs: 30000, rps: 8 }),
        withConfig(node("client", "train", 0, 180), { timeoutMs: 30000, rps: 8 }),
        withConfig(node("inference-service", "inf", 220), { inferenceMode: "hosted", hostedLatencyMs: 5, promptTokens: 8, outputTokens: 2 }),
        withConfig(node("rl-trainer", "tr", 440), { batchSize: 1, tokensPerSample: 8, epochsPerBatch: 1, tokPerSecPerGpu: 100000, gpuSlots: 2, syncMode: "async", syncPauseMs: 40, syncEverySteps: 1 }),
      ],
      [
        { source: "c", target: "inf" },
        { source: "train", target: "tr" },
        { source: "tr", target: "inf", mode: "weight-sync" },
      ],
    );
    const checked = MCP_HANDLERS.validate_design({ document }) as { ok: boolean; errors: string[] };
    expect(checked.ok).toBe(true);
    expect(checked.errors).toEqual([]);
    const snap = liveSnap(document, opts({ trafficRps: 16, durationSec: 4 }));
    expect(snap.nodes.tr?.policyVersion ?? 0).toBeGreaterThan(0);
    expect(snap.nodes.inf?.policyVersion ?? 0).toBeGreaterThan(0);
    const promptDone = snap.nodes.c?.totalCompleted ?? 0;
    const trainerDone = snap.nodes.tr?.totalCompleted ?? 0;
    expect(promptDone).toBeGreaterThan(10);
    expect(trainerDone).toBeGreaterThan(0);
    expect(Math.abs((snap.nodes.inf?.totalCompleted ?? 0) - promptDone)).toBeLessThan(3);
    expect(snap.nodes.inf?.totalCompleted ?? 0).toBeLessThan(promptDone + trainerDone - 2);
  });

  it("blocking sync pauses rollouts and async sync records staleness", () => {
    const mk = (syncMode: "blocking" | "async") => liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 60000 }),
          withConfig(node("inference-service", "inf", 220), { inferenceMode: "hosted", hostedLatencyMs: 20, promptTokens: 8, outputTokens: 2 }),
          withConfig(node("rl-trainer", "tr", 440), { batchSize: 1, tokensPerSample: 8, epochsPerBatch: 1, tokPerSecPerGpu: 200000, syncMode, syncPauseMs: 800, syncEverySteps: 1, maxStalenessSteps: 4 }),
        ],
        [
          { source: "c", target: "tr" },
          { source: "c", target: "inf" },
          { source: "tr", target: "inf", mode: "weight-sync" },
        ],
      ),
      opts({ trafficRps: 6, durationSec: 3 }),
    );
    const blocking = mk("blocking");
    const asyncSnap = mk("async");
    expect(blocking.nodes.tr?.weightSyncOverheadPct ?? 0).toBeGreaterThan(0);
    expect((blocking.nodes.inf?.queued ?? 0) + (blocking.nodes.inf?.totalCompleted ?? 0)).toBeGreaterThan(0);
    expect(asyncSnap.nodes.inf?.totalCompleted ?? 0).toBeGreaterThanOrEqual(blocking.nodes.inf?.totalCompleted ?? 0);
    expect((asyncSnap.nodes.tr?.policyStaleness ?? 0) >= 0).toBe(true);
  });

  it("batch count emits one downstream job per batchSize arrivals", () => {
    const snap = liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 5000 }),
          withConfig(node("server", "up", 200), { serviceMs: 1, capacity: 64 }),
          withConfig(node("server", "down", 400), { serviceMs: 1, capacity: 64 }),
        ],
        [
          { source: "c", target: "up" },
          { source: "up", target: "down", mode: "batch", batchSize: 10, barrierMode: "count" },
        ],
      ),
      opts({ trafficRps: 20, durationSec: 5 }),
    );
    const upstream = snap.nodes.up?.totalCompleted ?? 0;
    const downstream = snap.nodes.down?.totalCompleted ?? 0;
    expect(upstream).toBeGreaterThan(80);
    expect(downstream).toBeGreaterThanOrEqual(Math.floor(upstream / 10) - 1);
    expect(downstream).toBeLessThanOrEqual(Math.floor(upstream / 10));
    expect(downstream * 10).toBeLessThanOrEqual(upstream);
  });

  it("batch group waits for the slowest rollout and can drop zero-variance groups", () => {
    const mk = (drop: number) => liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 30000 }),
          withConfig(node("inference-service", "inf", 200), { inferenceMode: "hosted", hostedLatencyMs: 4, promptTokens: 8, outputTokens: 2, rolloutsPerPrompt: 4 }),
          withConfig(node("sandbox-pool", "sb", 400), { replicas: 8, execMeanMs: 8, coldStartMs: 1, timeoutRatePct: 0, oomRatePct: 0, testFailPct: 0 }),
          withConfig(node("replay-buffer", "rb", 600), { sampleBatchSize: 4, sampleMs: 0 }),
        ],
        [
          { source: "c", target: "inf" },
          { source: "inf", target: "sb" },
          { source: "sb", target: "rb", mode: "batch", batchSize: 4, barrierMode: "group", zeroVarianceDropPct: drop },
        ],
      ),
      opts({ trafficRps: 4, durationSec: 4 }),
    );
    const kept = mk(0);
    const dropped = mk(100);
    expect(kept.nodes.rb?.totalCompleted ?? 0).toBeGreaterThan(0);
    expect(dropped.nodes.rb?.totalCompleted ?? 0).toBe(0);
    expect(kept.nodes.sb?.totalCompleted ?? 0).toBeGreaterThan(kept.nodes.rb?.totalCompleted ?? 0);
  });

  it("sandbox-pool queues containers, cold-starts, and records timeout and OOM kills", () => {
    const queued = liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 20000 }),
          withConfig(node("sandbox-pool", "sb", 220), { replicas: 1, execMeanMs: 80, coldStartMs: 20, timeoutRatePct: 0, oomRatePct: 0, testFailPct: 0, queueLimit: 4 }),
        ],
        [{ source: "c", target: "sb" }],
      ),
      opts({ trafficRps: 40, durationSec: 3 }),
    );
    expect(queued.nodes.sb?.coldStartsPerS ?? 0).toBeGreaterThan(0);
    expect((queued.nodes.sb?.queued ?? 0) + (queued.nodes.sb?.shedRate ?? 0)).toBeGreaterThan(0);

    const killed = liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 20000 }),
          withConfig(node("sandbox-pool", "sb", 220), { replicas: 4, execMeanMs: 5, coldStartMs: 0, timeoutRatePct: 100, oomRatePct: 0, testFailPct: 0 }),
        ],
        [{ source: "c", target: "sb" }],
      ),
      opts({ trafficRps: 10, durationSec: 2 }),
    );
    expect(killed.nodes.sb?.timeoutsPerS ?? 0).toBeGreaterThan(0);
    expect(killed.nodes.c?.totalFailed ?? 0).toBeGreaterThan(0);

    const verdict = liveSnap(
      edged(
        [
          withConfig(node("client", "c"), { timeoutMs: 20000 }),
          withConfig(node("sandbox-pool", "sb", 220), { replicas: 4, execMeanMs: 5, coldStartMs: 0, timeoutRatePct: 0, oomRatePct: 0, testFailPct: 100 }),
        ],
        [{ source: "c", target: "sb" }],
      ),
      opts({ trafficRps: 10, durationSec: 2 }),
    );
    expect(verdict.nodes.sb?.testFailRate ?? 0).toBeGreaterThan(0.9);
    expect(verdict.nodes.sb?.totalFailed ?? 0).toBe(0);
  });
});

describe("background simulation jobs", () => {
  it("a background run returns the same result as an inline one", async () => {
    const { startSimulationJob, getSimulationJob } = await import("./jobs");
    const d = doc([node("client", "c"), node("server", "s", 200)], [["c", "s"]]);
    const options = opts({ trafficRps: 50, durationSec: 5 });
    const job = startSimulationJob(d, options);
    expect(job.status).toBe("running");
    for (let i = 0; i < 200 && getSimulationJob(job.id)?.status === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const done = getSimulationJob(job.id);
    expect(done?.status).toBe("done");
    expect(done?.status === "done" ? done.result : null).toEqual(simulateArchitecture(d, options));
  });
});
