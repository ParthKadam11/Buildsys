import { describe, expect, it } from "vitest";
import { MCP_HANDLERS } from "./tools";
import type { WorkspaceDocument } from "../domain";

const create = MCP_HANDLERS.create_design;
const simulate = MCP_HANDLERS.simulate_design;
const validate = MCP_HANDLERS.validate_design;

function smallDesign() {
  return create({
    name: "Shop API",
    nodes: [
      { id: "web", type: "client" },
      { id: "gw", type: "api-gateway" },
      { id: "api", type: "server" },
      { id: "db", type: "database" },
    ],
    edges: [
      { from: "web", to: "gw" },
      { from: "gw", to: "api" },
      { from: "api", to: "db" },
    ],
  }) as { document: WorkspaceDocument; warnings: string[] };
}

describe("mcp tools", () => {
  it("list_components filters by category and query", () => {
    const all = MCP_HANDLERS.list_components({}) as { count: number; components: { type: string }[] };
    expect(all.count).toBeGreaterThan(40);
    const ai = MCP_HANDLERS.list_components({ category: "AI Infrastructure" }) as { components: { type: string }[] };
    expect(ai.components.some((c) => c.type === "inference-service")).toBe(true);
    const q = MCP_HANDLERS.list_components({ query: "vector" }) as { components: { type: string }[] };
    expect(q.components.map((c) => c.type)).toContain("vector-database");
  });

  it("get_component resolves vendor kinds to registry entries", () => {
    const got = MCP_HANDLERS.get_component({ type: "inference" }) as { type: string; vendorKind: string };
    expect(got.type).toBe("inference-service");
    expect(got.vendorKind).toBe("inference");
    expect(() => MCP_HANDLERS.get_component({ type: "nope" })).toThrow(/unknown component type/);
  });

  it("create_design builds a laid-out document and skips bad edges with warnings", () => {
    const { document, warnings } = smallDesign();
    expect(document.nodes).toHaveLength(4);
    expect(document.edges).toHaveLength(3);
    expect(warnings).toEqual([]);
    // Auto-layout: depth columns increase left to right.
    const x = (id: string) => document.nodes.find((n) => n.id === id)!.position.x;
    expect(x("db")).toBeGreaterThan(x("api"));
    expect(x("api")).toBeGreaterThan(x("gw"));
    expect(x("gw")).toBeGreaterThan(x("web"));

    const bad = create({
      nodes: [{ id: "only", type: "server" }],
      edges: [{ from: "only", to: "ghost" }],
    }) as { document: WorkspaceDocument; warnings: string[] };
    expect(bad.document.edges).toHaveLength(0);
    expect(bad.warnings.some((w) => w.includes("ghost"))).toBe(true);
    expect(bad.warnings.some((w) => w.includes("no client"))).toBe(true);
  });

  it("create_design accepts vendor kind names and explicit config", () => {
    const { document } = create({
      nodes: [
        { id: "c", type: "client" },
        { id: "inf", type: "inference", config: { inferenceMode: "hosted", promptTokens: 2000 } },
      ],
      edges: [{ from: "c", to: "inf" }],
    }) as { document: WorkspaceDocument };
    const inf = document.nodes.find((n) => n.id === "inf")!;
    expect(inf.data.registryType).toBe("inference-service");
    expect(inf.data.config.promptTokens).toBe(2000);
  });

  it("validate_design reports schema errors and unreachable nodes", () => {
    const { document } = smallDesign();
    expect(validate({ document })).toMatchObject({ ok: true, errors: [] });
    const broken = validate({ document: { ...document, nodes: [] } }) as { ok: boolean; warnings: string[] };
    expect(broken.warnings.some((w) => w.includes("no client"))).toBe(true);
    const bad = validate({ document: { nope: true } }) as { ok: boolean; errors: string[] };
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it("simulate_design runs the created document end to end", () => {
    const { document } = smallDesign();
    const r = simulate({ document, trafficRps: 100, durationSec: 5, seed: 42 }) as {
      summary: { offered: number; completed: number; successRate: number };
      nodes: unknown[];
    };
    expect(r.summary.offered).toBeGreaterThan(400);
    expect(r.summary.completed).toBeGreaterThan(0);
    expect(r.summary.successRate).toBeGreaterThan(0.9);
    expect(r.nodes).toHaveLength(4);
  });

  it("simulate_design accepts a vendor topology and drops bad faults with warnings", () => {
    const r = simulate({
      topology: {
        seed: 7,
        nodes: [
          { id: "c", kind: "client", label: "Client", x: 0, y: 0, config: { rps: 60 } },
          { id: "s", kind: "service", label: "Server", x: 300, y: 0, config: { capacity: 16, serviceMs: 10 } },
        ],
        edges: [{ id: "e1", from: "c", to: "s", weight: 1 }],
        faults: [
          { atMs: 1000, action: "inject", nodeId: "ghost", kind: "crash" },
          { atMs: 2000, action: "inject", nodeId: "s", kind: "crash" },
        ],
      },
      trafficRps: 60,
      durationSec: 6,
      seed: 7,
    }) as { summary: { offered: number }; warnings: string[] };
    expect(r.summary.offered).toBeGreaterThan(300);
    expect(r.warnings.some((w) => w.includes("ghost"))).toBe(true);
  });

  it("simulate_design rejects unknown component types in a document", () => {
    const { document } = smallDesign();
    const mutated = {
      ...document,
      nodes: document.nodes.map((n) => (n.id === "db" ? { ...n, data: { ...n.data, registryType: "nope" } } : n)),
    };
    expect(() => simulate({ document: mutated })).toThrow(/invalid document/);
  });
});
