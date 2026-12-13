import type { BuildsysEdge, BuildsysNode, WorkspaceDocument } from "./domain";
import { getComponentDefinition } from "./registry";

export function createNodeFromRegistry(type: string, id: string, position: { x: number; y: number }): BuildsysNode | null {
  const definition = getComponentDefinition(type);
  if (!definition) return null;
  return {
    id,
    type: "buildsys",
    position,
    data: {
      registryType: type,
      label: definition.name,
      description: definition.description,
      config: { ...definition.defaultConfig },
      resources: { capacity: "", latencyMs: 0, replicas: 1 },
    },
  };
}

export function duplicateSelectedNodes(document: WorkspaceDocument, selectedIds: readonly string[], idFactory: (index: number) => string): WorkspaceDocument {
  if (selectedIds.length === 0) return document;
  const selected = new Set(selectedIds);
  const idMap = new Map<string, string>();
  const copies = document.nodes
    .filter((node) => selected.has(node.id))
    .map((node, index) => {
      const id = idFactory(index);
      idMap.set(node.id, id);
      return {
        ...structuredClone(node),
        id,
        position: { x: node.position.x + 32, y: node.position.y + 32 },
      } as BuildsysNode;
    });
  const edgeCopies = document.edges
    .filter((edge) => selected.has(edge.source) && selected.has(edge.target))
    .map((edge, index) => ({
      ...structuredClone(edge),
      id: `${edge.id}-copy-${index}`,
      source: idMap.get(edge.source) ?? edge.source,
      target: idMap.get(edge.target) ?? edge.target,
    }));
  return { ...document, nodes: [...document.nodes, ...copies], edges: [...document.edges, ...edgeCopies], selectedNodeId: copies[0]?.id ?? document.selectedNodeId };
}

export function createBuildsysEdge(source: string, target: string, id: string): BuildsysEdge {
  return {
    id,
    source,
    target,
    type: "buildsys",
    data: { protocol: "HTTP" },
  };
}

export function isValidConnection(sourceType: string, targetType: string): boolean {
  if (sourceType === targetType) return false;
  if (sourceType === "circuit-breaker" || targetType === "circuit-breaker") return true;
  if (sourceType === "rate-limiter") return targetType !== "object-storage" && targetType !== "cdn";
  return true;
}
