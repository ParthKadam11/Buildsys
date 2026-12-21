import { describe, expect, it } from "vitest";
import { buildTopology, ourTypeForTheirKind } from "./topology";
import type { NodeKind } from "../../vendor/sim/sim/types";

function configFor(kind: NodeKind, config: Record<string, unknown>): Record<string, unknown> {
  const types = ["client", ourTypeForTheirKind(kind)!, "server"];
  const document = {
    version: 1,
    name: "mapping",
    nodes: types.map((registryType, i) => ({
      id: `n${i}`, type: "buildsys", position: { x: i * 300, y: 0 },
      data: { registryType, label: `n${i}`, description: "", config: i === 1 ? config : {}, resources: { capacity: "", latencyMs: 0, replicas: 1 } },
    })),
    edges: [0, 1].map((i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}`, type: "buildsys", data: { protocol: "HTTP" } })),
  };
  return buildTopology(document as never, { trafficRps: 50, seed: 1 }).nodes[1]!.config as unknown as Record<string, unknown>;
}

describe("inspector fields reach the engine", () => {
  it.each([
    ["autoscaler", { targetUtilPct: 80 }, { targetUtil: 0.8 }],
    ["autoscaler", { scaleStepSharePct: 50, minCapacity: 2, maxCapacity: 12 }, { scaleStepPct: 0.5, minCapacity: 2, maxCapacity: 12 }],
    ["region", { regions: 3, activeRegion: 1, failoverMs: 4000 }, { regions: 3, activeRegion: 1, failoverMs: 4000 }],
    ["cron", { intervalSec: 5, batchSize: 40 }, { intervalMs: 5000, batchSize: 40 }],
    ["websocket", { connectionSec: 30 }, { connectionMs: 30_000 }],
    ["sidecar", { outlierAfter: 4, openSec: 10 }, { outlierAfter: 4, openMs: 10_000 }],
    ["bulkhead", { bulkheadMax: 8, bulkheadMode: "wait", acquireTimeoutMs: 250 }, { bulkheadMax: 8, bulkheadMode: "wait", acquireTimeoutMs: 250 }],
    ["edgecompute", { edgeSharePct: 70, cpuMsCap: 50 }, { edgeShare: 0.7, cpuMsCap: 50 }],
    ["loadshedder", { lowPrioritySharePct: 40, priorityReservePct: 25 }, { lowPriorityShare: 0.4, priorityReserve: 0.25 }],
    ["timeseriesdb", { rangeQueryFractionPct: 30, rangeQueryMs: 120 }, { rangeQueryFraction: 0.3, rangeQueryMs: 120 }],
    ["replica", { freshReads: true, flushEveryMs: 200 }, { freshReads: 1, flushEveryMs: 200 }],
    ["menv", { resetPolicy: "reject" }, { resetPolicy: "reject" }],
    ["finetune", { inferencePremiumPct: 80 }, { inferencePremiumPct: 80 }],
  ] as const)("%s %j", (kind, inspector, engine) => {
    expect(configFor(kind as NodeKind, inspector)).toMatchObject(engine);
  });

  it("clamps percentages into the engine's 0..1 range", () => {
    expect(configFor("autoscaler", { targetUtilPct: 250 }).targetUtil).toBe(1);
  });
});
