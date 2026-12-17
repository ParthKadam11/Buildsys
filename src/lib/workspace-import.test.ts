import { describe, expect, it } from "vitest";
import { MCP_HANDLERS } from "./mcp/tools";
import { parseWorkspaceImport } from "./workspace-import";
import type { WorkspaceDocument } from "./domain";

function mcpResult() {
  return MCP_HANDLERS.create_design({
    name: "RAG ingestion",
    nodes: [
      { id: "src", type: "client" },
      { id: "chunk", type: "document-chunker" },
      { id: "embed", type: "embedding-model" },
      { id: "vdb", type: "vector-database" },
    ],
    edges: [
      { from: "src", to: "chunk" },
      { from: "chunk", to: "embed" },
      { from: "embed", to: "vdb" },
    ],
  }) as { document: WorkspaceDocument; warnings: string[] };
}

describe("parseWorkspaceImport", () => {
  it("opens the create_design result as-is", () => {
    const result = mcpResult();
    const parsed = parseWorkspaceImport(JSON.stringify(result));
    expect(parsed.ok && parsed.source).toBe("mcp");
    if (!parsed.ok) return;
    expect(parsed.document.name).toBe("RAG ingestion");
    expect(parsed.document.nodes.map((n) => n.id)).toEqual(result.document.nodes.map((n) => n.id));
    expect(parsed.document.edges).toHaveLength(result.document.edges.length);
  });

  it("opens an exported workspace document", () => {
    const { document } = mcpResult();
    const parsed = parseWorkspaceImport(JSON.stringify({ ...document, selectedNodeId: "chunk" }));
    expect(parsed.ok && parsed.source).toBe("document");
    if (parsed.ok) expect(parsed.document.selectedNodeId).toBeNull();
  });

  it("finds the design inside a fenced chat reply", () => {
    const text = `Here is your pipeline:\n\n\`\`\`json\n${JSON.stringify(mcpResult(), null, 2)}\n\`\`\`\nSimulated p95 is under budget.`;
    const parsed = parseWorkspaceImport(text);
    expect(parsed.ok).toBe(true);
  });

  it("converts a vendor topology and lays out nodes without positions", () => {
    const parsed = parseWorkspaceImport(JSON.stringify({
      nodes: [
        { id: "c", kind: "client" },
        { id: "s", kind: "service" },
      ],
      edges: [{ from: "c", to: "s" }],
    }));
    expect(parsed.ok && parsed.source).toBe("topology");
    if (!parsed.ok) return;
    expect(parsed.document.nodes.map((n) => n.data.registryType)).toEqual(["client", "server"]);
    expect(parsed.document.nodes[0].position).not.toEqual(parsed.document.nodes[1].position);
    expect(parsed.document.edges[0]).toMatchObject({ source: "c", target: "s" });
  });

  it("names what is wrong instead of opening a broken design", () => {
    expect(parseWorkspaceImport("not json").ok).toBe(false);
    expect(parseWorkspaceImport(JSON.stringify({ hello: "world" }))).toEqual({ ok: false, message: "This JSON is not an Buildsys design." });
    const { document } = mcpResult();
    const bad = { ...document, nodes: [{ ...document.nodes[0], data: { ...document.nodes[0].data, registryType: "teleporter" } }] };
    const parsed = parseWorkspaceImport(JSON.stringify(bad));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(/teleporter/);
    const topo = parseWorkspaceImport(JSON.stringify({ nodes: [{ id: "x", kind: "warp" }], edges: [] }));
    expect(topo.ok).toBe(false);
  });
});
