import type { BuildsysEdge, BuildsysNode, WorkspaceDocument } from "./domain";

const at = (col: number, row: number) => ({ x: 80 + col * 280, y: 80 + row * 260 });

function node(
  id: string,
  registryType: string,
  label: string,
  col: number,
  row: number,
  config: Record<string, unknown> = {},
): BuildsysNode {
  return {
    id,
    type: "buildsys",
    position: at(col, row),
    data: { registryType, label, description: label, config, resources: { capacity: "", latencyMs: 0, replicas: 1 } },
  };
}

function edge(id: string, source: string, target: string): BuildsysEdge {
  return { id, source, target, type: "buildsys", data: { protocol: "HTTP" } };
}

function doc(name: string, nodes: BuildsysNode[], edges: BuildsysEdge[]): WorkspaceDocument {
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

export function createCorrectiveRagPreset(): WorkspaceDocument {
  return doc("Corrective RAG", [
    node("c", "client", "Client", 0, 1),
    node("rr", "retriever", "Retriever", 1, 1),
    node("ev", "server", "Evaluator", 2, 1),
    node("inf", "inference-service", "Generator", 3, 1, { inferenceMode: "hosted", hostedLatencyMs: 40 }),
  ], [edge("e0", "c", "rr"), edge("e1", "rr", "ev"), edge("e2", "ev", "inf")]);
}

export function createCitationPreset(): WorkspaceDocument {
  return doc("Citation checker", [
    node("c", "client", "Client", 0, 1),
    node("inf", "inference-service", "Answer", 1, 1, { fanoutCount: 4, inferenceMode: "hosted", hostedLatencyMs: 30 }),
    node("g", "guardrails", "Citation check", 2, 1),
  ], [edge("e0", "c", "inf"), edge("e1", "inf", "g")]);
}

export function createSandboxPreset(): WorkspaceDocument {
  return doc("Sandbox tool", [
    node("c", "client", "Client", 0, 1),
    node("q", "message-queue", "Tool queue", 1, 1),
    node("t", "tool-executor", "Sandbox", 2, 1, { replicas: 1 }),
    node("fn", "serverless", "Cell", 3, 1),
  ], [edge("e0", "c", "q"), edge("e1", "q", "t"), edge("e2", "t", "fn")]);
}

export function createWebSearchPreset(): WorkspaceDocument {
  return doc("Web search tool", [
    node("c", "client", "Client", 0, 1),
    node("t", "tool-executor", "Search tool", 1, 1),
  ], [edge("e0", "c", "t")]);
}

export function createFetchPreset(): WorkspaceDocument {
  return doc("Fetch tool", [
    node("c", "client", "Client", 0, 1),
    node("t", "tool-executor", "Fetch tool", 1, 1),
  ], [edge("e0", "c", "t")]);
}

export function createSessionMemoryPreset(): WorkspaceDocument {
  return doc("Session memory", [
    node("c", "client", "Client", 0, 1),
    node("cache", "cache", "Thread cache", 1, 1, { hitRatePct: 80 }),
    node("db", "database", "Thread store", 2, 1),
  ], [edge("e0", "c", "cache"), edge("e1", "cache", "db")]);
}

export function createLongTermMemoryPreset(): WorkspaceDocument {
  return doc("Long-term memory", [
    node("c", "client", "Client", 0, 1),
    node("v", "vector-database", "Memory index", 1, 1),
    node("db", "database", "Memory store", 2, 0),
    node("q", "message-queue", "Write-back", 2, 2),
    node("w", "worker", "Memory writer", 3, 2),
  ], [edge("e0", "c", "v"), edge("e1", "v", "db"), edge("e2", "db", "q"), edge("e3", "q", "w")]);
}

export function createFeedbackPreset(): WorkspaceDocument {
  return doc("Feedback pipeline", [
    node("c", "client", "Client", 0, 1),
    node("ps", "pub-sub", "Feedback topic", 1, 1),
    node("q", "message-queue", "Curation queue", 2, 1),
    node("w", "worker", "Curator", 3, 1),
    node("db", "database", "Feedback store", 4, 1),
  ], [edge("e0", "c", "ps"), edge("e1", "ps", "q"), edge("e2", "q", "w"), edge("e3", "w", "db")]);
}

export function createLabellingPreset(): WorkspaceDocument {
  return doc("Labelling queue", [
    node("c", "client", "Client", 0, 1),
    node("q", "message-queue", "Label queue", 1, 1),
    node("rq", "human-review", "Annotators", 2, 1, { capacity: 3, reviewSec: 30 }),
  ], [edge("e0", "c", "q"), edge("e1", "q", "rq")]);
}

export const AI_PRESETS = [
  createQueryRewritePreset,
  createParentChildPreset,
  createCorrectiveRagPreset,
  createCitationPreset,
  createSandboxPreset,
  createWebSearchPreset,
  createFetchPreset,
  createSessionMemoryPreset,
  createLongTermMemoryPreset,
  createFeedbackPreset,
  createLabellingPreset,
] as const;
