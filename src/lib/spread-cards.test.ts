import { describe, expect, it } from "vitest";
import type { BuildsysNode } from "./domain";
import { estimateCardWidth, spreadOverlappingCards } from "./spread-cards";
import { createNodeFromRegistry } from "./workspace-actions";

const at = (id: string, label: string, x: number, y: number): BuildsysNode => {
  const n = createNodeFromRegistry("server", id, { x, y })!;
  return { ...n, data: { ...n.data, label } };
};

function overlaps(nodes: BuildsysNode[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const ax = a.position.x;
      const bx = b.position.x;
      const xOver = ax < bx + estimateCardWidth(b.data.label) && bx < ax + estimateCardWidth(a.data.label);
      const yOver = Math.abs(a.position.y - b.position.y) < 252;
      if (xOver && yOver) out.push(`${a.id}/${b.id}`);
    }
  }
  return out;
}

describe("spreadOverlappingCards", () => {
  it("leaves a well-spaced design untouched", () => {
    const nodes = [at("a", "Client", 0, 0), at("b", "Server", 400, 0), at("c", "Database", 400, 300)];
    expect(spreadOverlappingCards(nodes)).toBe(nodes);
  });

  it("pulls apart an agent layout that ignored long card names", () => {
    // Shaped like an MCP design: 230px columns, 90px rows, names up to 340px wide.
    const nodes = [
      at("browser", "Browser (trader)", 0, 160),
      at("nginx", "nginx (TLS reverse proxy)", 200, 160),
      at("web", "web: Next.js BFF + Auth.js", 400, 160),
      at("oms", "oms: Hono order service + outbox relay", 620, 40),
      at("pg", "Postgres (users + OMS orders)", 620, 130),
      at("gw", "engine-gateway: Redis Streams consumer", 800, 200),
      at("ex", "exchange: matching engine + WAL", 960, 200),
      at("streams", "Redis Streams (orders:commands)", 620, 260),
      at("pubsub", "Redis pub/sub + md:events (market data)", 800, 300),
      at("same", "Duplicate", 0, 160),
    ];
    expect(overlaps(nodes).length).toBeGreaterThan(0);
    const spread = spreadOverlappingCards(nodes);
    expect(overlaps(spread)).toEqual([]);
    // Order along each axis is kept for cards that did not need stacking.
    const x = (id: string) => spread.find((n) => n.id === id)!.position.x;
    expect(x("browser")).toBeLessThan(x("nginx"));
    expect(x("nginx")).toBeLessThan(x("web"));
    expect(x("web")).toBeLessThan(x("oms"));
  });

  it("is deterministic", () => {
    const nodes = [at("a", "A", 0, 0), at("b", "B", 100, 20), at("c", "C", 120, 60)];
    expect(spreadOverlappingCards(nodes)).toEqual(spreadOverlappingCards(nodes));
  });
});
