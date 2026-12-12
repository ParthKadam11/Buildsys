import { describe, expect, it } from "vitest";
import { readoutFor } from "../../vendor/sim/components/Canvas";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { NodeConfig, NodeStats } from "../../vendor/sim/sim/types";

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
