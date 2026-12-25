import { describe, expect, it } from "vitest";
import { footerCellsFor, readoutFor } from "../../vendor/sim/components/Canvas";
import type { NodeKind } from "../../vendor/sim/sim/types";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { NodeConfig, NodeStats, RouteStats } from "../../vendor/sim/sim/types";

/**
 * Saturation is not failure: a server at 95% busy with a healthy queue
 * and zero errors must not paint danger red (dot + meter bar). Danger
 * is reserved for user impact - errors - or a model that cannot run.
 */

function stats(patch: Partial<NodeStats>): NodeStats {
  return {
    inFlight: 0,
    queued: 0,
    throughput: 100,
    arrivalRate: 100,
    utilization: 0,
    p50: 10,
    p95: 20,
    p99: 30,
    errorRate: 0,
    shedRate: 0,
    timeoutRate: 0,
    hitRate: 0,
    totalCompleted: 1000,
    totalFailed: 0,
    queueLimit: 64,
    staleReadRate: 0,
    maxShardUtilization: 0,
    minShardUtilization: 0,
    shardUtilization: [],
    instances: 1,
    ...patch,
  } as NodeStats;
}

describe("server saturation is not an alarm", () => {
  it("a saturated server with no errors reads warn, not danger", () => {
    const cfg = defaultConfig("service");
    const saturated = readoutFor("service", stats({ utilization: 0.95, inFlight: 19, queued: 40 }), cfg);
    expect(saturated.health).toBe("warn");
    // The meter still shows the saturation honestly.
    expect(saturated.load).toBeGreaterThanOrEqual(0.9);
  });

  it("a saturated server that is failing still reads danger", () => {
    const cfg = defaultConfig("service");
    const failing = readoutFor("service", stats({ utilization: 0.95, inFlight: 19, queued: 40, errorRate: 0.25 }), cfg);
    expect(failing.health).toBe("danger");
  });

  it("a quiet server reads ok", () => {
    const cfg = defaultConfig("service");
    expect(readoutFor("service", stats({ utilization: 0.3 }), cfg).health).toBe("ok");
  });
});

describe("saturation alone never paints danger, for any kind", () => {
  const saturated = [
    ["lb", { utilization: 0.95 }],
    ["cache", { utilization: 0.95, hitRate: 0.8 }],
    ["shard", { maxShardUtilization: 0.95 }],
    ["db", { utilization: 0.95 }],
    ["worker", { utilization: 0.95 }],
    ["embedding", { utilization: 0.95 }],
    ["reranker", { utilization: 0.95 }],
    ["retriever", { utilization: 0.95, modelledFailurePct: 2 }],
    ["reviewqueue", { utilization: 0.95 }],
    ["finetune", { utilization: 0.95 }],
  ] as const;
  for (const [kind, patch] of saturated) {
    it(`${kind} at 95% load with no errors reads warn, not danger`, () => {
      const cfg = defaultConfig(kind);
      expect(readoutFor(kind, stats(patch), cfg).health).toBe("warn");
    });
  }

  it("a voice queue 95% full reads warn, not danger", () => {
    const cfg = { ...defaultConfig("queue"), queueLimit: 100 };
    expect(readoutFor("queue", stats({ queued: 95, inFlight: 0 }), cfg).health).toBe("warn");
  });

  it("an autoscaler chasing its setpoint reads warn, not danger", () => {
    const s = stats({ watchedUtil: 0.7, setpoint: 0.7, targetInstances: 4, watchedInstances: 2, scalePhase: "warming" });
    expect(readoutFor("autoscaler", s, defaultConfig("autoscaler")).health).toBe("warn");
  });
});

describe("by-design refusals warn first, danger only at real impact share", () => {
  it("object storage slowdowns: small share warns, dominant share is danger", () => {
    const cfg = defaultConfig("objectstore");
    expect(readoutFor("objectstore", stats({ slowdownRate: 1, throughput: 99 }), cfg).health).toBe("warn");
    expect(readoutFor("objectstore", stats({ slowdownRate: 50, throughput: 50 }), cfg).health).toBe("danger");
  });

  it("cold storage quota refusals: small share warns", () => {
    const cfg = defaultConfig("coldstorage");
    expect(readoutFor("coldstorage", stats({ throttledRate: 1, throughput: 99 }), cfg).health).toBe("warn");
    expect(readoutFor("coldstorage", stats({ throttledRate: 60, throughput: 40 }), cfg).health).toBe("danger");
  });

  it("websocket connection refusals: small share warns", () => {
    const cfg = defaultConfig("websocket");
    const s = stats({ connectionsOpen: 50, maxConnections: 100, connectRate: 99, connectionRejectRate: 1 });
    expect(readoutFor("websocket", s, cfg).health).toBe("warn");
  });

  it("lambda throttles: small share warns", () => {
    const cfg = defaultConfig("lambda");
    const s = stats({ throttledRate: 1, throughput: 99, runningNow: 10 });
    expect(readoutFor("lambda", s, cfg).health).toBe("warn");
  });

  it("bulkhead refusals: small share warns", () => {
    const cfg = defaultConfig("bulkhead");
    const s = stats({ bulkheadInFlight: 5, bulkheadLimit: 10, bulkheadRejectedRate: 1, throughput: 99 });
    expect(readoutFor("bulkhead", s, cfg).health).toBe("warn");
  });

  it("stream retention drops: small share warns, dominant share is danger", () => {
    const cfg = defaultConfig("streambroker");
    const small = stats({ consumerLag: 10, retentionDropRate: 1, deliveryRate: 99, queueLimit: 1000 });
    expect(readoutFor("streambroker", small, cfg).health).toBe("warn");
    const big = stats({ consumerLag: 10, retentionDropRate: 50, deliveryRate: 50, queueLimit: 1000 });
    expect(readoutFor("streambroker", big, cfg).health).toBe("danger");
  });

  it("retry queue dead letters: small share warns", () => {
    const cfg = defaultConfig("retryqueue");
    const s = stats({ deadLetterRate: 1, deliveredRate: 99, queued: 5 });
    expect(readoutFor("retryqueue", s, cfg).health).toBe("warn");
  });

  it("write-behind flush failures: small share warns", () => {
    const cfg = defaultConfig("writebehind");
    const s = stats({ flushFailRate: 1, flushedRate: 99 });
    expect(readoutFor("writebehind", s, cfg).health).toBe("warn");
  });

  it("load shedder high-priority cuts: small share warns", () => {
    const cfg = defaultConfig("loadshedder");
    const s = stats({ highSheddedRate: 1, highAdmittedRate: 99, lowSheddedRate: 0 });
    expect(readoutFor("loadshedder", s, cfg).health).toBe("warn");
  });

  it("but a limiter refusing the majority still reads danger", () => {
    const cfg = defaultConfig("ratelimiter");
    const s = stats({ throttledRate: 60, admittedRate: 40 });
    expect(readoutFor("ratelimiter", s, cfg).health).toBe("danger");
  });

  it("but an open breaker still reads danger", () => {
    const cfg = defaultConfig("breaker");
    const s = stats({ breakerState: "open", rejectedRate: 10 });
    expect(readoutFor("breaker", s, cfg).health).toBe("danger");
  });
});

describe("drawer footer shows only metrics that apply to the kind", () => {
  it("kinds with no footer-applicable metrics show no footer at all", () => {
    for (const kind of ["queue", "autoscaler", "ratelimiter", "cron", "observability"] as const) {
      expect(footerCellsFor(kind), kind).toEqual([]);
    }
  });

  it("structurally-zero util is gone where utilisation cannot move", () => {
    for (const kind of ["lb", "client", "queue", "ratelimiter", "breaker", "pubsub", "cron", "autoscaler", "guardrail", "inference"] as const) {
      expect(footerCellsFor(kind), kind).not.toContain("util");
    }
  });

  it("cells duplicating the header readout are not repeated in the footer", () => {
    // Server header already shows busy % and waiting count.
    expect(footerCellsFor("service")).toEqual(["p95", "done"]);
    // Queue header already is the depth.
    expect(footerCellsFor("queue")).toEqual([]);
    // Worker header already shows busy %, backlog and done rate.
    expect(footerCellsFor("worker")).toEqual(["p95"]);
  });

  it("kinds whose work is queueing or scanning keep queue and util", () => {
    expect(footerCellsFor("redactor")).toEqual(["util", "queue", "p95", "done"]);
    expect(footerCellsFor("inference")).toEqual(["queue", "p95", "done"]);
    expect(footerCellsFor("reviewqueue")).toEqual(["p95"]);
  });

  it("every kind in the union has a footer decision", () => {
    const kinds: NodeKind[] = [
      "client", "lb", "service", "cache", "db", "queue", "worker", "autoscaler", "region",
      "cdn", "ratelimiter", "breaker", "replica", "shard", "objectstore", "searchindex",
      "timeseriesdb", "graphdb", "coldstorage", "vectordb", "streambroker", "pubsub",
      "websocket", "apigateway", "sidecar", "lambda", "cron", "bulkhead", "retryqueue",
      "transcoder", "edgecompute", "writebehind", "loadshedder", "observability", "evals",
      "guardrail", "redactor", "inference", "embedding", "retriever", "reranker",
      "reviewqueue", "finetune",
    ];
    for (const kind of kinds) expect(Array.isArray(footerCellsFor(kind)), kind).toBe(true);
  });
});

describe("activity is not an alarm for quality-gated kinds", () => {
  it("guardrail: blocking attacks at the measured 4% FPR reads ok", () => {
    const cfg = defaultConfig("guardrail");
    const calm = stats({ blockedRate: 5, fprMeasured: 0.04, passedRate: 90 });
    expect(readoutFor("guardrail", calm, cfg).health).toBe("ok");
    expect(readoutFor("guardrail", stats({ blockedRate: 5, fprMeasured: 0.15 }), cfg).health).toBe("warn");
    expect(readoutFor("guardrail", stats({ blockedRate: 5, fprMeasured: 0.25 }), cfg).health).toBe("danger");
  });

  it("redactor: the expected 19% leak at default recall and 2 entities reads ok", () => {
    const cfg = defaultConfig("redactor");
    expect(readoutFor("redactor", stats({ leakRate: 0.19, utilization: 0.1 }), cfg).health).toBe("ok");
    expect(readoutFor("redactor", stats({ leakRate: 0.3 }), cfg).health).toBe("warn");
    expect(readoutFor("redactor", stats({ leakRate: 0.5 }), cfg).health).toBe("danger");
    const one = { ...cfg, entitiesPerRequest: 1 };
    expect(readoutFor("redactor", stats({ leakRate: 0.19 }), one).health).toBe("warn");
  });

  it("kv cache: reclaimable cached blocks are not an alarm; shedding is", () => {
    const cfg = defaultConfig("kvcache");
    const cached = stats({ usedBlocks: 100, freeBlocks: 900, cachedBlocks: 850, shedRate: 0 });
    expect(readoutFor("kvcache", cached, cfg).health).toBe("ok");
    expect(readoutFor("kvcache", { ...cached, shedRate: 2 }, cfg).health).toBe("warn");
  });

  it("spec decode: a slowdown below 1x warns", () => {
    const cfg = defaultConfig("specdecode");
    const slow = stats({ utilization: 0.1, speedupVsNoDraft: 0.8, acceptedPerS: 10, rejectedPerS: 30 });
    expect(readoutFor("specdecode", slow, cfg).health).toBe("warn");
    expect(readoutFor("specdecode", { ...slow, speedupVsNoDraft: 1.8 }, cfg).health).toBe("ok");
  });

  it("sidecar: one upstream failure does not warn; halfway to ejection does", () => {
    const cfg = defaultConfig("sidecar");
    const one = stats({ breakerState: "closed", consecutiveFails: 1, upstreamFailRate: 1 });
    expect(readoutFor("sidecar", one, cfg).health).toBe("ok");
    const half = stats({ breakerState: "closed", consecutiveFails: 3, upstreamFailRate: 1 });
    expect(readoutFor("sidecar", half, cfg).health).toBe("warn");
  });
});

describe("inference sparkline follows the displayed latency", () => {
  it("hosted spark is TTFT, not the structurally-zero TPOT", () => {
    const cfg = { ...defaultConfig("inference"), inferenceMode: "hosted" as const };
    const s = stats({ ttftMeanMs: 800, tpotMeanMs: 0 });
    expect(readoutFor("inference", s, cfg as NodeConfig).spark).toBe(800);
  });

  it("self-hosted spark stays TPOT", () => {
    const cfg = { ...defaultConfig("inference"), inferenceMode: "selfHosted" as const };
    const s = stats({ ttftMeanMs: 200, tpotMeanMs: 12 });
    expect(readoutFor("inference", s, cfg as NodeConfig).spark).toBe(12);
  });
});

describe("inference pool saturation is not an alarm", () => {
  const cfg = { ...defaultConfig("inference"), inferenceMode: "selfHosted" as const };

  it("a full KV pool with no errors reads warn, not danger", () => {
    const s = stats({ kvOccupancy: 0.97, tpotMeanMs: 12, ttftMeanMs: 200, outTokRate: 3000, inTokRate: 9000 });
    expect(readoutFor("inference", s, cfg as NodeConfig).health).toBe("warn");
  });

  it("a model that does not fit still reads danger", () => {
    const s = stats({ kvOccupancy: 0.4, fitsOnGpus: false });
    expect(readoutFor("inference", s, cfg as NodeConfig).health).toBe("danger");
  });
});

describe("client health: slow is a warning, failing is danger", () => {
  const cfg = defaultConfig("client");
  const route = (patch: Partial<RouteStats>): RouteStats => ({
    clientId: "c",
    offeredRps: 100,
    goodputRps: 100,
    failedRps: 0,
    errorRate: 0,
    p50: 3000,
    p95: 6000,
    p99: 9000,
    failureRates: {},
    totalRequests: 1000,
    totalCompleted: 1000,
    totalFailed: 0,
    failuresByReason: {},
    history: [],
    ...patch,
  });

  it("a healthy LLM path with a 9 s p99 and no failures warns, not red", () => {
    expect(readoutFor("client", stats({}), cfg, 0, route({})).health).toBe("warn");
  });

  it("a client whose requests fail still reads danger", () => {
    expect(readoutFor("client", stats({}), cfg, 0, route({ goodputRps: 80, failedRps: 20, errorRate: 0.2 })).health).toBe("danger");
  });

  it("a fast, clean client reads ok", () => {
    expect(readoutFor("client", stats({}), cfg, 0, route({ p50: 20, p95: 40, p99: 60 })).health).toBe("ok");
  });
});
