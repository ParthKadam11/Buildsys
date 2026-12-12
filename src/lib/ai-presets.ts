import type { ArchflowEdge, ArchflowNode, WorkspaceDocument } from "./domain";

const at = (col: number, row: number) => ({ x: 80 + col * 280, y: 80 + row * 260 });

function node(
  id: string,
  registryType: string,
  label: string,
  col: number,
  row: number,
  config: Record<string, unknown> = {},
): ArchflowNode {
  return {
    id,
    type: "archflow",
    position: at(col, row),
    data: { registryType, label, description: label, config, resources: { capacity: "", latencyMs: 0, replicas: 1 } },
  };
}

function edge(id: string, source: string, target: string): ArchflowEdge {
  return { id, source, target, type: "archflow", data: { protocol: "HTTP" } };
}

function doc(name: string, nodes: ArchflowNode[], edges: ArchflowEdge[]): WorkspaceDocument {
  return { version: 1, name, nodes, edges, snapToGrid: true, selectedNodeId: null, onboardingDismissed: true };
}

/** Query rewrite / HyDE: one rewrite fans out M retrievals. HyDE nDCG@10 44.5 → 61.3 is learning text. */
export function createQueryRewritePreset(): WorkspaceDocument {
  return doc(
    "Query rewrite retrieval",
    [
      node("c", "client", "Client", 0, 1),
      node("inf", "inference-service", "Query rewrite", 1, 1, { fanoutCount: 3, promptTokens: 64, outputTokens: 32, hostedLatencyMs: 40, inferenceMode: "hosted" }),
      node("rr", "retriever", "Retriever", 2, 1),
    ],
    [edge("e0", "c", "inf"), edge("e1", "inf", "rr")],
  );
}

/** Parent-child chunking. LlamaIndex example defaults 2048 / 512 / 128. Preference 0.525 is roughly even. */
export function createParentChildPreset(): WorkspaceDocument {
  return doc(
    "Parent-child retrieval",
    [
      node("c", "client", "Client", 0, 1),
      node("emb", "embedding-model", "Child embed", 1, 1, { tokensPerRequest: 512 }),
      node("v", "vector-database", "Child vectors", 2, 1),
      node("db", "database", "Parent store", 2, 0, {}),
    ],
    [edge("e0", "c", "emb"), edge("e1", "emb", "v")],
  );
}

export const AI_PRESETS = [createQueryRewritePreset, createParentChildPreset] as const;
