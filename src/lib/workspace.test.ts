import { describe, expect, it } from "vitest";
import { workspaceDocumentSchema } from "./domain";
import { createExampleArchitecture } from "./example";
import { componentRegistry, getComponentDefinition } from "./registry";
import { LocalWorkspaceStorage } from "./storage";
import { theirKindFor } from "./sim/topology";
import { createNodeFromRegistry, duplicateSelectedNodes, isValidConnection } from "./workspace-actions";
import { useWorkspaceStore } from "../store/workspace";

describe("component registry", () => {
  it("registers every required component exactly once", () => {
    const types = componentRegistry.map((c) => c.type);
    expect(new Set(types).size).toBe(types.length);
    for (const type of [
      "client", "api-gateway", "load-balancer", "server", "worker", "serverless",
      "database", "read-replica", "cache", "message-queue", "stream-broker",
      "object-storage", "cdn", "rate-limiter", "circuit-breaker",
    ]) {
      expect(getComponentDefinition(type), type).toBeDefined();
    }
  });

  it("seeds learning content for every component", () => {
    for (const component of componentRegistry) {
      expect(component.learning.what.length).toBeGreaterThan(0);
      expect(component.learning.failureScenarios.length).toBeGreaterThan(0);
    }
  });

  it("maps every registered component to a simulator kind", () => {
    expect(componentRegistry.filter((c) => !theirKindFor(c.type)).map((c) => c.type)).toEqual([]);
  });
});

describe("workspace document", () => {
  it("validates the example architecture", () => {
    const example = createExampleArchitecture();
    expect(workspaceDocumentSchema.safeParse(example).success).toBe(true);
    expect(example.nodes.length).toBeGreaterThanOrEqual(7);
    expect(example.edges.length).toBeGreaterThanOrEqual(5);
  });

  it("rejects an invalid document", () => {
    expect(workspaceDocumentSchema.safeParse({ version: 99 }).success).toBe(false);
  });
});

describe("workspace actions", () => {
  it("creates a typed node from the registry", () => {
    const node = createNodeFromRegistry("server", "n1", { x: 10, y: 20 });
    expect(node?.data.registryType).toBe("server");
    // Server config is the generic schema: simulation knobs come from the
    // vendor preset defaults at topology-build time, not stored config.
    expect(node?.data.config).toEqual({});
    expect(createNodeFromRegistry("nope", "n2", { x: 0, y: 0 })).toBeNull();
  });

  it("duplicates internal edges with remapped endpoints", () => {
    const doc = createExampleArchitecture();
    const next = duplicateSelectedNodes(doc, ["example-server", "example-db"], (i) => `copy-${i}`);
    expect(next.nodes).toHaveLength(doc.nodes.length + 2);
    const internal = next.edges.filter((e) => e.source.startsWith("copy-") && e.target.startsWith("copy-"));
    expect(internal).toHaveLength(1);
    expect(internal[0].source).not.toBe("example-server");
  });

  it("enforces connection rules", () => {
    expect(isValidConnection("server", "server")).toBe(false);
    expect(isValidConnection("client", "server")).toBe(true);
    expect(isValidConnection("rate-limiter", "cdn")).toBe(false);
    expect(isValidConnection("circuit-breaker", "database")).toBe(true);
  });
});

describe("local storage adapter", () => {
  it("round-trips a valid document and rejects invalid input", async () => {
    const data = new Map<string, string>();
    const storage = new LocalWorkspaceStorage({
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, v); },
      removeItem: (k) => { data.delete(k); },
    });
    const doc = createExampleArchitecture();
    expect((await storage.save(doc)).status).toBe("ok");
    const loaded = await storage.load();
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") expect(loaded.document.nodes).toHaveLength(doc.nodes.length);

    data.set("buildsys.workspace.v1", JSON.stringify({ version: 42 }));
    expect((await storage.load()).status).toBe("error");
  });
});

describe("workspace store", () => {
  it("undoes and redoes document changes", () => {
    const store = useWorkspaceStore.getState();
    store.replaceDocument({ version: 1, name: "A", nodes: [], edges: [], snapToGrid: true, selectedNodeId: null, onboardingDismissed: false });
    store.setWorkspaceName("B");
    expect(useWorkspaceStore.getState().document.name).toBe("B");
    useWorkspaceStore.getState().undo();
    expect(useWorkspaceStore.getState().document.name).toBe("A");
    useWorkspaceStore.getState().redo();
    expect(useWorkspaceStore.getState().document.name).toBe("B");
    useWorkspaceStore.getState().removeNode("missing");
  });
});
