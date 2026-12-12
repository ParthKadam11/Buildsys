import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { Topology } from "../../vendor/sim/sim/types";
import { findBottleneck } from "../../vendor/sim/learn/bottleneck";
import { firstLoud, unseenLevel } from "./useWhatHappened";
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
