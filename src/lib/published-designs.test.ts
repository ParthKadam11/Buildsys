import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseWorkspaceImport } from "./workspace-import";

const dir = join(process.cwd(), "public", "designs");

describe("published workspace designs", () => {
  it.each([
    ["chat-inference-service.json", 27, 27],
    ["post-training-rl-feedback-loop.json", 15, 16],
    ["llm-safety-gateway.json", 15, 17],
  ])("%s opens as a complete workspace", (file, nodes, edges) => {
    const parsed = parseWorkspaceImport(readFileSync(join(dir, file), "utf8"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.document.nodes).toHaveLength(nodes);
    expect(parsed.document.edges).toHaveLength(edges);
    const ids = new Set(parsed.document.nodes.map((n) => n.id));
    for (const edge of parsed.document.edges) {
      expect(ids.has(edge.source)).toBe(true);
      expect(ids.has(edge.target)).toBe(true);
    }
  });

  it("uses names that short workspace links can load", () => {
    for (const file of readdirSync(dir)) {
      expect(file).toMatch(/^[a-z0-9-]+\.json$/);
      expect(parseWorkspaceImport(readFileSync(join(dir, file), "utf8")).ok).toBe(true);
    }
  });
});
