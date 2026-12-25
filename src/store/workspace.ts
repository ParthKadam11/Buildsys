import { create } from "zustand";
import type { BuildsysEdge, BuildsysNode, ActivityEvent, WorkspaceDocument } from "../lib/domain";

export type SaveStatus = "idle" | "loading" | "saving" | "saved" | "error";

interface WorkspaceState {
  document: WorkspaceDocument;
  past: WorkspaceDocument[];
  future: WorkspaceDocument[];
  saveStatus: SaveStatus;
  saveError: string | null;
  activity: ActivityEvent[];
  hydrated: boolean;
  /* Transient node positions during a canvas drag gesture. Written per
     pointermove and consumed only by SimAdapter's render topology, so a
     drag never re-renders the workspace tree or rebuilds the engine
     topology; committed to `document` once on drop. */
  dragPositions: Record<string, { x: number; y: number }>;
  setDocument: (document: WorkspaceDocument) => void;
  replaceDocument: (document: WorkspaceDocument) => void;
  setNodes: (nodes: BuildsysNode[]) => void;
  setEdges: (edges: BuildsysEdge[]) => void;
  updateNode: (id: string, updater: (node: BuildsysNode) => BuildsysNode) => void;
  updateEdge: (id: string, updater: (edge: BuildsysEdge) => BuildsysEdge) => void;
  setGroups: (groups: WorkspaceDocument["groups"]) => void;
  removeNode: (id: string) => void;
  removeEdge: (id: string) => void;
  setSelectedNodeId: (id: string | null) => void;
  setWorkspaceName: (name: string) => void;
  setSnapToGrid: (enabled: boolean) => void;
  setOnboardingDismissed: (dismissed: boolean) => void;
  addActivity: (event: Omit<ActivityEvent, "id" | "timestamp">) => void;
  setSaveStatus: (status: SaveStatus, error?: string | null) => void;
  setHydrated: (hydrated: boolean) => void;
  undo: () => void;
  redo: () => void;
}

export const emptyWorkspace = (): WorkspaceDocument => ({
  version: 1,
  name: "Untitled architecture",
  nodes: [],
  edges: [],
  snapToGrid: true,
  selectedNodeId: null,
  onboardingDismissed: false,
});

function commit(state: WorkspaceState, next: WorkspaceDocument): Partial<WorkspaceState> {
  if (JSON.stringify(state.document) === JSON.stringify(next)) return {};
  return {
    document: next,
    past: [...state.past.slice(-49), state.document],
    future: [],
  };
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  document: emptyWorkspace(),
  past: [],
  future: [],
  saveStatus: "idle",
  saveError: null,
  activity: [],
  hydrated: false,
  dragPositions: {},

  setDocument: (document) => set((state) => commit(state, document)),
  replaceDocument: (document) => set({ document, past: [], future: [] }),
  setNodes: (nodes) => set((state) => commit(state, { ...state.document, nodes })),
  setEdges: (edges) => set((state) => commit(state, { ...state.document, edges })),
  updateNode: (id, updater) => set((state) => {
    const nodes = state.document.nodes.map((node) => node.id === id ? updater(node) : node);
    return commit(state, { ...state.document, nodes });
  }),
  updateEdge: (id, updater) => set((state) => {
    const edges = state.document.edges.map((edge) => edge.id === id ? updater(edge) : edge);
    return commit(state, { ...state.document, edges });
  }),
  setGroups: (groups) => set((state) => commit(state, { ...state.document, groups })),
  removeNode: (id) => set((state) => {
    const document = {
      ...state.document,
      nodes: state.document.nodes.filter((node) => node.id !== id),
      edges: state.document.edges.filter((edge) => edge.source !== id && edge.target !== id),
      selectedNodeId: state.document.selectedNodeId === id ? null : state.document.selectedNodeId,
      groups: state.document.groups
        ?.map((group) => ({ ...group, nodeIds: group.nodeIds.filter((nodeId) => nodeId !== id) }))
        .filter((group) => group.nodeIds.length > 0),
    };
    return commit(state, document);
  }),
  removeEdge: (id) => set((state) => commit(state, {
    ...state.document,
    edges: state.document.edges.filter((edge) => edge.id !== id),
  })),
  setSelectedNodeId: (selectedNodeId) => set((state) => ({
    document: { ...state.document, selectedNodeId },
  })),
  setWorkspaceName: (name) => set((state) => commit(state, { ...state.document, name })),
  setSnapToGrid: (snapToGrid) => set((state) => ({ document: { ...state.document, snapToGrid } })),
  setOnboardingDismissed: (onboardingDismissed) => set((state) => ({ document: { ...state.document, onboardingDismissed } })),
  addActivity: (event) => set((state) => ({
    activity: [{ ...event, id: `${event.kind}-${Date.now()}-${state.activity.length}`, timestamp: Date.now() }, ...state.activity].slice(0, 200),
  })),
  setSaveStatus: (saveStatus, saveError = null) => set({ saveStatus, saveError }),
  setHydrated: (hydrated) => set({ hydrated }),
  undo: () => {
    const state = get();
    if (state.past.length === 0) return;
    const previous = state.past[state.past.length - 1];
    set({ document: previous, past: state.past.slice(0, -1), future: [state.document, ...state.future].slice(0, 50) });
  },
  redo: () => {
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    set({ document: next, past: [...state.past, state.document].slice(-50), future: state.future.slice(1) });
  },
}));
