import { describe, expect, it } from "vitest";
import { MCP_HANDLERS } from "./tools";
import type { WorkspaceDocument } from "../domain";
import { buildTopology, carriedClientLoad, supportsReplicas } from "../sim/topology";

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

describe("mcp design ids", () => {
  it("simulate_design and validate_design accept the designId from create_design", () => {
    const { designId, document } = smallDesign() as unknown as { designId: string; document: WorkspaceDocument };
    expect(designId).toMatch(/^[a-f0-9]{12}$/);
    expect(validate({ designId })).toMatchObject({ ok: true });
    expect(simulate({ designId, trafficRps: 20, durationSec: 5 })).toEqual(simulate({ document, trafficRps: 20, durationSec: 5 }));
    expect(() => simulate({ designId: "missing" })).toThrow(/create_design again/);
  });
});

describe("mcp background simulation", () => {
  it("a background run is polled with get_simulation and matches the inline result", async () => {
    const { designId } = smallDesign() as unknown as { designId: string };
    const started = simulate({ designId, trafficRps: 20, durationSec: 5, background: true }) as { jobId: string; status: string };
    expect(started.status).toBe("running");
    let polled = MCP_HANDLERS.get_simulation({ jobId: started.jobId }) as { status: string };
    for (let i = 0; i < 200 && polled.status === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      polled = MCP_HANDLERS.get_simulation({ jobId: started.jobId }) as { status: string };
    }
    expect(polled).toEqual({ jobId: started.jobId, ...(simulate({ designId, trafficRps: 20, durationSec: 5 }) as object), status: "done" });
    expect(() => MCP_HANDLERS.get_simulation({ jobId: "missing" })).toThrow(/not found or expired/);
  });

  it("runs above the inline limit start in the background on their own", () => {
    const { designId } = smallDesign() as unknown as { designId: string };
    const started = simulate({ designId, trafficRps: 1000, durationSec: 300 }) as { jobId?: string; status: string };
    expect(started.jobId).toBeTruthy();
    expect(started.status).toBe("running");
  });
});

describe("mcp rag chain", () => {
  type Sim = {
    summary: { p50Ms: number; successRate: number; explanations: string[] };
    nodes: { id: string; avgLatencyMs: number; processed: number }[];
  };
  const rag = (clientTimeoutMs?: number) =>
    create({
      name: "RAG",
      nodes: [
        { id: "u", type: "client", ...(clientTimeoutMs ? { config: { timeoutMs: clientTimeoutMs } } : {}) },
        { id: "ret", type: "retriever" },
        { id: "rr", type: "reranker" },
        { id: "llm", type: "inference-service" },
      ],
      edges: [{ from: "u", to: "ret" }, { from: "ret", to: "rr" }, { from: "rr", to: "llm" }],
    }) as { document: WorkspaceDocument };

  it("every stage after the retriever is called and the model's generation time shows on its node", () => {
    const sim = simulate({ document: rag(10000).document, trafficRps: 5, durationSec: 30, seed: 42 }) as Sim;
    const llm = sim.nodes.find((n) => n.id === "llm")!;
    expect(llm.processed).toBeGreaterThan(50);
    expect(sim.summary.successRate).toBeGreaterThan(0.99);
    // Generation dominates the path; the node must not read as near-free.
    expect(llm.avgLatencyMs).toBeGreaterThan(sim.summary.p50Ms * 0.8);
  });

  it("explains that timed-out requests are missing from the percentiles", () => {
    const sim = simulate({ document: rag().document, trafficRps: 5, durationSec: 30, seed: 42 }) as Sim;
    expect(sim.summary.successRate).toBeLessThan(0.5);
    expect(sim.summary.explanations.join(" ")).toMatch(/cover only completed requests/);
    expect(sim.summary.explanations.join(" ")).toMatch(/config\.timeoutMs/);
  });
});

describe("mcp tools", () => {
  it("list_components filters by category and query", () => {
    const all = MCP_HANDLERS.list_components({}) as { count: number; components: { type: string }[] };
    expect(all.count).toBeGreaterThan(40);
    const ai = MCP_HANDLERS.list_components({ category: "AI Inference" }) as { components: { type: string }[] };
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

  it("create_design warns on unknown config keys, syncs replicas, carries trafficRps, and maps shard partitions", () => {
    const res = create({
      name: "Checked",
      trafficRps: 2000,
      nodes: [
        { id: "u", type: "client" },
        { id: "api", type: "server", config: { replicas: 12, bogusKey: 99 } },
        { id: "db", type: "sharded-database", config: { partitions: 8 } },
      ],
      edges: [{ from: "u", to: "api" }, { from: "api", to: "db" }],
    }) as { document: WorkspaceDocument; warnings: string[] };

    expect(res.warnings.some((w) => w.includes('unknown config key "bogusKey"'))).toBe(true);
    const apiNode = res.document.nodes.find((n) => n.id === "api")!;
    expect(apiNode.data.resources.replicas).toBe(12);
    expect(carriedClientLoad(res.document)).toBe(2000);

    const topo = buildTopology(res.document, { trafficRps: 2000 });
    const dbNode = topo.nodes.find((n) => n.id === "db")!;
    expect(dbNode.config.shardCount).toBe(8);
    expect(supportsReplicas("service")).toBe(true);
    expect(supportsReplicas("shard")).toBe(false);
  });

  it("create_design preserves groups, weight-sync, batch edges, and sandbox-pool", () => {
    const res = create({
      name: "RL loop",
      nodes: [
        { id: "c", type: "client" },
        { id: "inf", type: "inference-service", config: { rolloutsPerPrompt: 8, outputTokenTail: "heavy" } },
        { id: "sb", type: "sandbox-pool" },
        { id: "tr", type: "rl-trainer", config: { algorithm: "grpo", refModelKl: true } },
        { id: "kv", type: "kv-router", config: { prefixAware: true } },
        { id: "bad", type: "inference-service", config: { speculativeDraft: "7b" } },
      ],
      edges: [
        { from: "c", to: "kv" },
        { from: "kv", to: "inf" },
        { from: "inf", to: "sb" },
        { from: "sb", to: "tr", mode: "batch", batchSize: 8, barrierMode: "group", zeroVarianceDropPct: 30 },
        { from: "tr", to: "inf", mode: "weight-sync" },
      ],
      groups: [{ id: "g1", label: "Rollout", nodeIds: ["inf", "sb"] }],
    }) as { document: WorkspaceDocument; warnings: string[] };
    expect(res.document.groups).toEqual([{ id: "g1", label: "Rollout", nodeIds: ["inf", "sb"] }]);
    expect(res.document.edges.find((e) => e.source === "tr")?.data?.mode).toBe("weight-sync");
    expect(res.document.edges.find((e) => e.source === "sb")?.data).toMatchObject({ mode: "batch", batchSize: 8, barrierMode: "group", zeroVarianceDropPct: 30 });
    expect(res.document.nodes.some((n) => n.data.registryType === "sandbox-pool")).toBe(true);
    expect(res.warnings.some((w) => w.includes("prefixAware"))).toBe(false);
    expect(res.warnings.some((w) => w.includes("speculativeDraft"))).toBe(true);
    const fromDoc = create({
      name: "From doc",
      nodes: [{ id: "a", type: "server" }, { id: "b", type: "database" }],
      edges: [{ from: "a", to: "b" }],
      document: { groups: [{ id: "g2", label: "Store", nodeIds: ["a", "b"] }] },
    }) as { document: WorkspaceDocument };
    expect(fromDoc.document.groups?.[0]?.label).toBe("Store");
    expect(MCP_HANDLERS.get_simulation).toBeTypeOf("function");
  });
});
