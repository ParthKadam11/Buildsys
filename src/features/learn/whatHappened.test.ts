import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { Topology } from "../../vendor/sim/sim/types";
import { findBottleneck } from "../../vendor/sim/learn/bottleneck";
import { firstLoud, shouldSurfaceLoud, unseenLevel } from "./useWhatHappened";
import { diagnoseDangerNodes } from "./diagnose";
import type { NodeStats, SimSnapshot } from "../../vendor/sim/sim/types";
import type { TimelineEvent } from "../../vendor/sim/learn/timeline";
import { Timeline, firstAttention } from "../../vendor/sim/learn/timeline";

/**
 * Host contract for the "What happened" and "Find the problem" overlays:
 * the vendored Timeline tracker and bottleneck judge, fed exactly the
 * snapshots the live feed publishes, must narrate overload and faults
 * and name the holding-back part.
 */

function topo(rps: number, serverPatch: Record<string, unknown>): Topology {
  return {
    seed: 42,
    nodes: [
      { id: "c", kind: "client", label: "Client", x: 0, y: 0, config: { ...defaultConfig("client"), rps } },
      { id: "s", kind: "service", label: "Server", x: 300, y: 0, config: { ...defaultConfig("service"), ...serverPatch } },
    ],
    edges: [{ id: "e1", from: "c", to: "s", weight: 1 }],
  } as Topology;
}

function run(topology: Topology, seconds: number, inject?: (engine: Engine) => void) {
  const engine = new Engine(topology);
  engine.setEdgeOutcomes(true);
  const timeline = new Timeline();
  let snapshot = engine.snapshot();
  let injected = false;
  for (let t = 0; t < seconds * 1000; t += 100) {
    engine.advance(100);
    snapshot = engine.snapshot();
    timeline.observe(topology, snapshot);
    if (inject && !injected) {
      inject(engine);
      injected = true;
    }
  }
  return { engine, snapshot, timeline };
}

describe("unseen severity (badge colour and dock surfacing)", () => {
  const line = (id: number, tone: TimelineEvent["tone"], loud = false): TimelineEvent =>
    ({ id, atMs: id * 1000, text: `line ${id}`, tone, loud });
  const lines = [line(1, "change"), line(2, "cause"), line(3, "better")];

  it("a deliberate fault is a cause, not an emergency", () => {
    expect(unseenLevel(lines, 1)).toBe("cause");
    expect(firstLoud(lines, 1)).toBeNull();
  });

  it("loud trouble outranks causes and surfaces the tab", () => {
    const withLoud = [...lines, line(4, "trouble", true)];
    expect(unseenLevel(withLoud, 1)).toBe("loud");
    expect(firstLoud(withLoud, 1)?.id).toBe(4);
  });

  it("seen lines are neither", () => {
    expect(unseenLevel(lines, 3)).toBeNull();
    expect(firstLoud(lines, 3)).toBeNull();
  });
});

describe("danger diagnosis defines the problem and the next step", () => {
  const topo = (nodes: { id: string; kind: string; label: string }[]): Topology =>
    ({ nodes, edges: [], seed: 42 }) as unknown as Topology;
  const snap = (nodes: Record<string, Partial<NodeStats>>, failures: unknown[] = []): SimSnapshot =>
    ({
      system: { timeMs: 1000 },
      nodes: Object.fromEntries(
        Object.entries(nodes).map(([id, patch]) => [
          id,
          { utilization: 0, throughput: 100, p99: 10, errorRate: 0, totalCompleted: 1000, totalFailed: 0, ...patch } as NodeStats,
        ]),
      ),
      activeFailures: failures,
    }) as unknown as SimSnapshot;

  it("a faulted server is diagnosed with a heal action", () => {
    const t = topo([{ id: "s", kind: "service", label: "Server" }]);
    const [d] = diagnoseDangerNodes(t, snap({ s: {} }, [{ nodeId: "s", kind: "crash", sinceMs: 0 }]));
    expect(d.nodeId).toBe("s");
    expect(d.reason).toContain("crashed");
    expect(d.canHeal).toBe(true);
    expect(d.solution).toContain("Heal");
  });

  it("saturation without failures is not diagnosed", () => {
    const t = topo([{ id: "s", kind: "service", label: "Server" }]);
    expect(diagnoseDangerNodes(t, snap({ s: { utilization: 0.97, queued: 40 } }))).toEqual([]);
  });

  it("a 25% error share is diagnosed with a select action", () => {
    const t = topo([{ id: "s", kind: "service", label: "Server" }]);
    const [d] = diagnoseDangerNodes(t, snap({ s: { errorRate: 0.25 } }));
    expect(d.reason).toContain("25%");
    expect(d.targetId).toBe("s");
    expect(d.canHeal).toBe(false);
  });

  it("small refusal shares are not diagnosed; dominant shares are", () => {
    const t = topo([{ id: "l", kind: "lambda", label: "Function" }]);
    expect(diagnoseDangerNodes(t, snap({ l: { throttledRate: 1, throughput: 99 } }))).toEqual([]);
    const [d] = diagnoseDangerNodes(t, snap({ l: { throttledRate: 50, throughput: 50 } }));
    expect(d.reason).toContain("throttling");
  });

  it("guardrail false positives and non-fitting inference are diagnosed", () => {
    const g = topo([{ id: "g", kind: "guardrail", label: "Guardrail" }]);
    expect(diagnoseDangerNodes(g, snap({ g: { fprMeasured: 0.04 } }))).toEqual([]);
    expect(diagnoseDangerNodes(g, snap({ g: { fprMeasured: 0.25 } }))[0].key).toBe("g:fpr");
    const inf = topo([{ id: "i", kind: "inference", label: "Inference" }]);
    const [d] = diagnoseDangerNodes(inf, snap({ i: { fitsOnGpus: false } }));
    expect(d.reason).toContain("does not fit");
  });

  it("startup transients with almost no settled flow are not diagnosed", () => {
    const t = topo([{ id: "s", kind: "service", label: "Server" }]);
    const early = snap({ s: { errorRate: 0.5, totalCompleted: 3, totalFailed: 3 } });
    expect(diagnoseDangerNodes(t, early)).toEqual([]);
    // A fault is a fact, not an estimate - diagnosed regardless of flow.
    const faulted = snap({ s: { totalCompleted: 0, totalFailed: 0 } }, [{ nodeId: "s", kind: "crash", sinceMs: 0 }]);
    expect(diagnoseDangerNodes(t, faulted)).toHaveLength(1);
  });

  it("client latency points the fix at the bottleneck node", () => {
    const t = topo([
      { id: "c", kind: "client", label: "Client" },
      { id: "s", kind: "service", label: "Server" },
    ]);
    const [d] = diagnoseDangerNodes(t, snap({ c: { p99: 3000, throughput: 50 }, s: {} }), { bottleneckId: "s" });
    expect(d.targetId).toBe("s");
    expect(d.solution).toContain("Server");
  });
});

describe("dock surfacing respects the user's chosen tab", () => {
  const base = { loudId: 9, active: false, suppressed: false, now: 100_000, cooldownUntil: 0, notifiedFor: 0 };

  it("surfaces once for a new loud line", () => {
    expect(shouldSurfaceLoud(base)).toBe(true);
    expect(shouldSurfaceLoud({ ...base, notifiedFor: 9 })).toBe(false);
  });

  it("stays quiet during the cooling-off window after leaving", () => {
    expect(shouldSurfaceLoud({ ...base, cooldownUntil: 200_000 })).toBe(false);
    expect(shouldSurfaceLoud({ ...base, now: 200_001, cooldownUntil: 200_000 })).toBe(true);
  });

  it("never surfaces while the tab shows or a lesson owns the canvas", () => {
    expect(shouldSurfaceLoud({ ...base, active: true })).toBe(false);
    expect(shouldSurfaceLoud({ ...base, suppressed: true })).toBe(false);
    expect(shouldSurfaceLoud({ ...base, loudId: null })).toBe(false);
  });
});

describe("what happened + find the problem backends", () => {
  it("narrates overload and names the holding-back part", () => {
    const topology = topo(400, { capacity: 2, serviceMs: 50, queueLimit: 20 });
    const { snapshot, timeline } = run(topology, 15);
    const lines = timeline.events();
    expect(lines.some((e) => e.tone === "trouble")).toBe(true);
    expect(firstAttention(lines, 0)).not.toBeNull();
    const verdict = findBottleneck(topology, snapshot);
    expect(verdict.kind).toBe("problem");
    if (verdict.kind === "problem") expect(verdict.nodeId).toBe("s");
  });

  it("stays quiet on a healthy run", () => {
    const topology = topo(20, { capacity: 8, serviceMs: 10, queueLimit: 64 });
    const { snapshot, timeline } = run(topology, 10);
    expect(timeline.events().filter((e) => e.loud)).toHaveLength(0);
    expect(findBottleneck(topology, snapshot).kind).not.toBe("problem");
  });

  it("narrates an injected crash as a cause line", () => {
    const topology = topo(50, { capacity: 4, serviceMs: 10, queueLimit: 64 });
    const { timeline } = run(topology, 8, (engine) => engine.injectFailure("s", "crash"));
    expect(timeline.events().some((e) => e.tone === "cause" && e.text.includes("crashed"))).toBe(true);
    expect(firstAttention(timeline.events(), 0)).not.toBeNull();
  });
});
