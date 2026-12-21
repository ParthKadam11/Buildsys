import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { NodeConfig, NodeKind, Topology } from "../../vendor/sim/sim/types";
import { buildSolutions } from "./solutionSteps";

function topo(nodes: Array<[string, NodeKind, Partial<NodeConfig>?]>, edges: Array<[string, string]> = []): Topology {
  return {
    nodes: nodes.map(([id, kind, config]) => ({ id, kind, label: id, x: 0, y: 0, config: { ...defaultConfig(kind), ...config } })),
    edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to, weight: 1 })),
  };
}

/** `advance` caps each call at a short frame, so run time in frames. */
function run(engine: Engine, ms: number) {
  for (let t = 0; t < ms; t += 100) engine.advance(100);
}

function snapshotAfter(t: Topology, ms: number) {
  const engine = new Engine(t, 1);
  run(engine, ms);
  return engine.snapshot();
}

const done = (m: ReturnType<typeof buildSolutions>) => m.checklist.filter((c) => c.done).map((c) => c.id);

describe("buildSolutions", () => {
  it("starts an empty canvas with adding a client", () => {
    const m = buildSolutions(topo([]), null, "idle");
    expect(done(m)).toEqual([]);
    expect(m.fixes[0]!.title).toBe("The canvas is empty");
    expect(m.complete).toBe(false);
  });

  it("asks for a traffic source when only servers exist", () => {
    const m = buildSolutions(topo([["Server", "service"]]), null, "idle");
    expect(m.fixes[0]!.key).toBe("setup:source");
  });

  it("asks to wire an unconnected client and offers to select it", () => {
    const m = buildSolutions(topo([["Client", "client", { rps: 10 }], ["Server", "service"]]), null, "idle");
    expect(done(m)).toEqual(["source"]);
    expect(m.fixes[0]!.key).toBe("setup:wired");
    expect(m.fixes[0]!.targetId).toBe("Client");
  });

  it("asks to raise traffic when the client sends nothing", () => {
    const m = buildSolutions(topo([["Client", "client", { rps: 0 }], ["Server", "service"]], [["Client", "Server"]]), null, "idle");
    expect(done(m)).toEqual(["source", "wired"]);
    expect(m.fixes[0]!.key).toBe("setup:rate");
  });

  it("offers Play once everything is wired, and Resume wording when paused", () => {
    const t = topo([["Client", "client", { rps: 10 }], ["Server", "service"]], [["Client", "Server"]]);
    const idle = buildSolutions(t, null, "idle");
    expect(done(idle)).toEqual(["source", "wired", "rate"]);
    expect(idle.fixes[0]!.canPlay).toBe(true);
    expect(buildSolutions(t, null, "paused").fixes[0]!.title).toBe("The live run is paused");
  });

  it("completes the flow when traffic runs and nothing is red", () => {
    const t = topo([["Client", "client", { rps: 20 }], ["Server", "service", { capacity: 64 }]], [["Client", "Server"]]);
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.complete).toBe(true);
    expect(m.fixes).toEqual([]);
  });

  it("lists a heal fix for a crashed component and leaves the flow incomplete", () => {
    const t = topo([["Client", "client", { rps: 20 }], ["Server", "service", { capacity: 64 }]], [["Client", "Server"]]);
    const engine = new Engine(t, 1);
    run(engine, 5_000);
    engine.injectFailure("Server", "crash");
    run(engine, 5_000);
    const m = buildSolutions(t, engine.snapshot(), "running");
    expect(m.complete).toBe(false);
    expect(m.fixes[0]!.canHeal).toBe(true);
    expect(m.fixes[0]!.steps[0]).toContain("Heal faults");
  });
});

/** The first "from X to Y" number pair in the fix's steps. */
function suggested(m: ReturnType<typeof buildSolutions>, field: string): { from: number; to: number } {
  const step = m.fixes.flatMap((f) => f.steps).find((s) => s.includes(`set ${field} from`));
  const match = step?.match(new RegExp(`set ${field} from (\\d+)\\D* to (\\d+)`));
  if (!match) throw new Error(`no ${field} step in ${JSON.stringify(m.fixes)}`);
  return { from: Number(match[1]), to: Number(match[2]) };
}

describe("exact fixes", () => {
  it("traces an overloaded server through its client and names the replica count that turns it green", () => {
    const server: Partial<NodeConfig> = { capacity: 4, serviceMs: 50, queueLimit: 8, errorRate: 0 };
    const t = topo([["Client", "client", { rps: 200 }], ["Server", "service", server]], [["Client", "Server"]]);
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes).toHaveLength(1);
    expect(m.fixes[0]!.targetId).toBe("Server");
    const { from, to } = suggested(m, "Replicas");
    expect(from).toBe(1);

    const fixed = topo([["Client", "client", { rps: 200 }], ["Server", "service", { ...server, instances: to }]], [["Client", "Server"]]);
    expect(buildSolutions(fixed, snapshotAfter(fixed, 10_000), "running").complete).toBe(true);
  });

  it("walks past a healthy load balancer to the overloaded server behind it", () => {
    const server: Partial<NodeConfig> = { capacity: 4, serviceMs: 50, queueLimit: 8, errorRate: 0 };
    const t = topo(
      [["Client", "client", { rps: 200 }], ["LB", "lb", { capacity: 1024 }], ["Server", "service", server]],
      [["Client", "LB"], ["LB", "Server"]],
    );
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes.every((f) => f.targetId === "Server")).toBe(true);
    expect(suggested(m, "Replicas").from).toBe(1);
  });

  it("names a too-short timeout and the timeout that turns it green", () => {
    const build = (timeoutMs: number) =>
      topo([["Client", "client", { rps: 20, timeoutMs, retries: 0 }], ["Server", "service", { capacity: 64, serviceMs: 200, errorRate: 0 }]], [["Client", "Server"]]);
    const t = build(100);
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes[0]!.targetId).toBe("Client");
    const { from, to } = suggested(m, "Timeout");
    expect(from).toBe(100);

    const fixed = build(to);
    expect(buildSolutions(fixed, snapshotAfter(fixed, 10_000), "running").complete).toBe(true);
  });

  it("names the wire that loops requests back, and deleting it clears the loop", () => {
    const nodes: Array<[string, NodeKind, Partial<NodeConfig>?]> = [
      ["Client", "client", { rps: 50 }],
      ["Web", "service", { capacity: 64, errorRate: 0 }],
      ["Worker", "service", { capacity: 64, errorRate: 0 }],
    ];
    const t = topo(nodes, [["Client", "Web"], ["Web", "Worker"], ["Worker", "Web"]]);
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes[0]!.wire).toEqual({ fromId: "Worker", toId: "Web" });

    const fixed = topo(nodes, [["Client", "Web"], ["Web", "Worker"]]);
    expect(buildSolutions(fixed, snapshotAfter(fixed, 10_000), "running").complete).toBe(true);
  });

  it("names a component's own random errors", () => {
    const t = topo([["Client", "client", { rps: 50 }], ["Server", "service", { capacity: 64, errorRate: 0.3 }]], [["Client", "Server"]]);
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes).toHaveLength(1);
    expect(m.fixes[0]!.steps[0]).toBe("Select Server and set Random errors from 30% to 0%.");
  });
});
