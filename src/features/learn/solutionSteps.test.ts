import { describe, expect, it } from "vitest";
import { Engine } from "../../vendor/sim/sim/engine";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { NodeConfig, NodeKind, Topology } from "../../vendor/sim/sim/types";
import { buildSolutions, holdSteady, type SolutionsModel } from "./solutionSteps";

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
    expect(m.fixes[0]!.steps[0]!.text).toContain("Heal faults");
  });
});

/** The first "from X to Y" number pair in the fix's steps. */
function suggested(m: ReturnType<typeof buildSolutions>, field: string): { from: number; to: number } {
  const step = m.fixes.flatMap((f) => f.steps).find((s) => s.text.includes(`set ${field} from`));
  const match = step?.text.match(new RegExp(`set ${field} from (\\d+)\\D* to (\\d+)`));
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
    expect(m.fixes[0]!.steps[0]!.text).toBe("Select Server and set Random errors from 30% to 0%.");
  });

  it("titles a shared cause after the part to change, with the symptom and cause as reasons, not steps", () => {
    const server: Partial<NodeConfig> = { capacity: 4, serviceMs: 50, queueLimit: 8, errorRate: 0 };
    const t = topo([["Client", "client", { rps: 200 }], ["Server", "service", server]], [["Client", "Server"]]);
    const fix = buildSolutions(t, snapshotAfter(t, 10_000), "running").fixes[0]!;
    expect(fix.title).toBe("Server needs attention");
    expect(fix.findings.some((f) => f.includes("turns away"))).toBe(true);
    expect(fix.steps.every((s) => s.text.startsWith("Select") || s.text.startsWith("Also"))).toBe(true);
  });

  it("tells a throttled API gateway to raise Allowed rate, not Replicas", () => {
    const t = topo(
      [["Client", "client", { rps: 200 }], ["GW", "apigateway", { rateLimitRps: 50, burst: 50 }], ["Server", "service", { capacity: 128 }]],
      [["Client", "GW"], ["GW", "Server"]],
    );
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    const stepText = m.fixes.flatMap((f) => f.steps).map((s) => s.text).join(" ");
    expect(stepText).toContain("Allowed rate");
    expect(stepText).not.toContain("set Replicas");
  });

  it("traces an open circuit breaker to the failing downstream service", () => {
    const t = topo(
      [
        ["Client", "client", { rps: 50 }],
        ["CB", "breaker"],
        ["Server", "service", { capacity: 64, errorRate: 0.9 }],
      ],
      [["Client", "CB"], ["CB", "Server"]],
    );
    const m = buildSolutions(t, snapshotAfter(t, 10_000), "running");
    expect(m.fixes.some((f) => f.targetId === "Server")).toBe(true);
    expect(m.fixes.flatMap((f) => f.steps).some((s) => s.text.includes("Random errors"))).toBe(true);
  });

  it("does not flag healthy LLM inference latency above 1s as a client danger", () => {
    const t = topo(
      [
        ["Client", "client", { rps: 5, timeoutMs: 30_000 }],
        ["LLM", "inference", { instances: 4, outputTokens: 200 }],
      ],
      [["Client", "LLM"]],
    );
    const m = buildSolutions(t, snapshotAfter(t, 15_000), "running");
    expect(m.complete).toBe(true);
    expect(m.fixes).toEqual([]);
  });
});

describe("holdSteady", () => {
  const model = (replicas: number, from = 2): SolutionsModel => ({
    checklist: [],
    complete: false,
    fixes: [{
      key: "Server:errors", title: "Server needs attention", reason: "Server is failing 92% of requests.", findings: [],
      steps: [{ text: `Select Server and set Replicas from ${from} to ${replicas}.` }],
      targetId: "Server", canHeal: false, canPlay: false,
    }],
  });

  it("keeps the shown card when a new sample only nudges its numbers", () => {
    const shown = model(34);
    expect(holdSteady(shown, model(35)).fixes[0]).toBe(shown.fixes[0]);
  });

  it("takes the new card when a number moves for real", () => {
    expect(holdSteady(model(34), model(60)).fixes[0]!.steps[0]!.text).toContain("to 60");
    expect(holdSteady(model(34, 2), model(34, 3)).fixes[0]!.steps[0]!.text).toContain("from 3");
  });
});
