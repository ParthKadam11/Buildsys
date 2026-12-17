import { describe, expect, it } from "vitest";
import type { NodeKind, NodeStats } from "../../vendor/sim/sim/types";
import { clampLoad, loadToPos, posToLoad, workloadProfile, type MetricInput } from "./workload";

type Spec = [id: string, kind: NodeKind];

function profile(nodes: Spec[], edges: [string, string][]) {
  return workloadProfile(
    nodes.map(([id, kind]) => ({ id, kind })),
    edges.map(([from, to]) => ({ from, to })),
  );
}

const labels = (p: ReturnType<typeof profile>) => p.metrics.map((m) => m.label);

const system = { p95: 23, goodputRps: 60, errorRate: 0, lostRps: 0 };

describe("workloadProfile", () => {
  it("keeps the web set for a web design", () => {
    const p = profile([["c", "client"], ["lb", "lb"], ["s", "service"], ["db", "db"]], [["c", "lb"], ["lb", "s"], ["s", "db"]]);
    expect(p.unit).toBe("req/s");
    expect(labels(p)).toEqual(["p95", "Goodput", "Failing", "Lost"]);
    expect(p.range.max).toBe(5000);
  });

  it("shows the LLM serving set when traffic reaches an inference node", () => {
    const p = profile([["c", "client"], ["gw", "apigateway"], ["m", "inference"]], [["c", "gw"], ["gw", "m"]]);
    expect(p.unit).toBe("req/s");
    expect(labels(p)).toEqual(["TTFT", "TPOT", "Tokens", "Goodput", "Failing"]);
    expect(p.range.max).toBe(1000);
  });

  it("shows steps, episodes, return and length for an RL loop", () => {
    const p = profile([["c", "client"], ["a", "agent"], ["e", "env"]], [["c", "a"], ["a", "e"]]);
    expect(p.unit).toBe("steps/s");
    expect(labels(p)).toEqual(["SPS", "Episodes", "Return", "Ep length", "Failing"]);
  });

  it("names RAG retrieval in queries and ingestion in documents", () => {
    const q = profile([["c", "client"], ["r", "retriever"], ["m", "inference"]], [["c", "r"], ["r", "m"]]);
    expect(q.unit).toBe("queries/s");
    expect(labels(q)).toContain("Tokens");
    const d = profile([["c", "client"], ["ch", "chunker"], ["em", "embedding"]], [["c", "ch"], ["ch", "em"]]);
    expect(d.unit).toBe("docs/s");
    expect(labels(d)).toEqual(["Indexed", "Chunks", "Embed", "Failing", "Lost"]);
  });

  it("falls back to requests when clients feed different units", () => {
    const p = profile([["in", "client"], ["q", "client"], ["ch", "chunker"], ["r", "retriever"]], [["in", "ch"], ["q", "r"]]);
    expect(p.id).toBe("requests");
  });

  it("gives training workloads their own figures and a smaller range", () => {
    const j = profile([["c", "client"], ["f", "finetune"]], [["c", "f"]]);
    expect(labels(j)).toEqual(["Running", "Done", "Cost", "Failing"]);
    expect(j.range.max).toBe(100);
    const m = profile([["c", "client"], ["sp", "selfplay"]], [["c", "sp"]]);
    expect(labels(m)).toEqual(["Played", "Elo", "Win rate", "Failing"]);
  });
});

describe("metric readings", () => {
  it("sums tokens and weights TTFT by throughput across inference nodes", () => {
    const p = profile([["c", "client"], ["m1", "inference"], ["m2", "inference"]], [["c", "m1"], ["c", "m2"]]);
    const input: MetricInput = {
      system,
      nodes: [
        { id: "c", kind: "client" },
        { id: "m1", kind: "inference" },
        { id: "m2", kind: "inference" },
      ],
      stats: {
        m1: { outTokRate: 300, ttftMeanMs: 100, throughput: 3 } as NodeStats,
        m2: { outTokRate: 200, ttftMeanMs: 400, throughput: 1 } as NodeStats,
      },
    };
    const get = (key: string) => p.metrics.find((m) => m.key === key)!.read(input);
    expect(get("tokens")).toEqual({ value: "500", unit: "tok/s" });
    // (100 × 3 + 400 × 1) / 4 = 175
    expect(get("ttft")).toEqual({ value: "175", unit: "ms" });
  });

  it("reads nothing before any node reports", () => {
    const p = profile([["c", "client"], ["m", "inference"]], [["c", "m"]]);
    const read = p.metrics.find((m) => m.key === "tokens")!.read({ system, nodes: [{ id: "m", kind: "inference" }], stats: {} });
    expect(read).toBeNull();
  });
});

describe("load range", () => {
  it("maps the log slider both ways and clamps into range", () => {
    const r = { min: 1, max: 100, ticks: [1, 10, 100] };
    expect(loadToPos(r, 10)).toBeCloseTo(0.5, 6);
    expect(posToLoad(r, 0.5)).toBe(10);
    expect(clampLoad(r, 4000)).toBe(100);
    expect(clampLoad(r, 0)).toBe(1);
  });
});
