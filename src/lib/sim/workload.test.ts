import { describe, expect, it } from "vitest";
import type { NodeKind, NodeStats } from "../../vendor/sim/sim/types";
import { readExtra, workloadProfile } from "./workload";

type Spec = [id: string, kind: NodeKind];

function profile(nodes: Spec[], edges: [string, string][]) {
  return workloadProfile(
    nodes.map(([id, kind]) => ({ id, kind })),
    edges.map(([from, to]) => ({ from, to })),
  );
}

describe("workloadProfile", () => {
  it("keeps plain requests for a web design", () => {
    const p = profile([["c", "client"], ["lb", "lb"], ["s", "service"], ["db", "db"]], [["c", "lb"], ["lb", "s"], ["s", "db"]]);
    expect(p.id).toBe("requests");
    expect(p.unit).toBe("req/s");
    expect(p.extra).toBeNull();
  });

  it("counts environment steps when the client drives an agent", () => {
    const p = profile([["c", "client"], ["a", "agent"], ["e", "env"]], [["c", "a"], ["a", "e"]]);
    expect(p.unit).toBe("steps/s");
    expect(p.extra?.label).toBe("Episodes");
  });

  it("names the unit after the nearest defining component, past gateways", () => {
    const p = profile(
      [["c", "client"], ["gw", "apigateway"], ["r", "retriever"], ["m", "inference"]],
      [["c", "gw"], ["gw", "r"], ["r", "m"]],
    );
    expect(p.id).toBe("queries");
    expect(p.extra?.label).toBe("Tokens");
  });

  it("measures RAG ingestion in documents with chunks beside it", () => {
    const p = profile([["c", "client"], ["ch", "chunker"], ["em", "embedding"], ["v", "vectordb"]], [["c", "ch"], ["ch", "em"], ["em", "v"]]);
    expect(p.unit).toBe("docs/s");
    expect(p.extra?.label).toBe("Chunks");
  });

  it("keeps requests for LLM serving and adds output tokens", () => {
    const p = profile([["c", "client"], ["m", "inference"]], [["c", "m"]]);
    expect(p.unit).toBe("req/s");
    expect(p.extra?.unit).toBe("tok/s");
  });

  it("falls back to requests when clients feed different units", () => {
    const p = profile(
      [["in", "client"], ["q", "client"], ["ch", "chunker"], ["r", "retriever"]],
      [["in", "ch"], ["q", "r"]],
    );
    expect(p.id).toBe("requests");
  });

  it("uses each RL component's own unit when it is fed directly", () => {
    expect(profile([["c", "client"], ["x", "replay"]], [["c", "x"]]).unit).toBe("trans/s");
    expect(profile([["c", "client"], ["x", "selfplay"]], [["c", "x"]]).unit).toBe("matches/s");
    expect(profile([["c", "client"], ["x", "curriculum"]], [["c", "x"]]).unit).toBe("eps/s");
    expect(profile([["c", "client"], ["x", "finetune"]], [["c", "x"]]).unit).toBe("jobs/s");
  });
});

describe("readExtra", () => {
  it("sums only the nodes that report the figure", () => {
    const p = profile([["c", "client"], ["m1", "inference"], ["m2", "inference"], ["s", "service"]], [["c", "m1"], ["c", "m2"], ["m1", "s"]]);
    const nodes = [
      { id: "c", kind: "client" as NodeKind },
      { id: "m1", kind: "inference" as NodeKind },
      { id: "m2", kind: "inference" as NodeKind },
      { id: "s", kind: "service" as NodeKind },
    ];
    const stats = {
      m1: { outTokRate: 300 } as NodeStats,
      m2: { outTokRate: 200 } as NodeStats,
      s: { outTokRate: 999 } as NodeStats,
    };
    expect(readExtra(p.extra!, nodes, stats)).toBe(500);
    expect(readExtra(p.extra!, nodes, {})).toBeNull();
  });
});
