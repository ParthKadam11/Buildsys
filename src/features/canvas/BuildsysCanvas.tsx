"use client";

import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type EdgeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { memo, useCallback, useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import {
  Activity,
  Award,
  Binary,
  Box,
  BrainCircuit,
  Cable,
  ChartLine,
  CheckCircle2,
  Clock,
  Cloud,
  Cog,
  Columns3,
  Container,
  Copy,
  CopyPlus,
  Cpu,
  Database,
  Earth,
  Film,
  Fingerprint,
  Flame,
  Gamepad,
  Gauge,
  GaugeCircle,
  GitBranch,
  Globe2,
  GraduationCap,
  Grid3x3,
  HardDrive,
  History,
  Inbox,
  Layers,
  ListEnd,
  ListOrdered,
  Maximize,
  Medal,
  Minimize,
  Minus,
  Monitor,
  Network,
  PackageOpen,
  PenLine,
  PlayCircle,
  Plus,
  Radio,
  RotateCw,
  Route,
  Router,
  Scaling,
  Scissors,
  Search,
  Server,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Sword,
  Table,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  Waypoints,
  Workflow,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { BuildsysEdge, BuildsysNodeData, WorkspaceDocument } from "../../lib/domain";
import { getComponentDefinition } from "../../lib/registry";
import { createBuildsysEdge, isValidConnection } from "../../lib/workspace-actions";
import { ToolbarButton } from "../../components/ui/primitives";
import { TrafficDots, type EdgeDotStatsFrame } from "./TrafficDots";
import { CanvasErrorBoundary } from "../../components/ui/canvas-boundary";

const ICONS: Record<string, LucideIcon> = {
  Monitor, Network, Waypoints, Server, Cog, Zap, Database, Copy, Gauge,
  ListEnd, Workflow, PackageOpen, Globe2, GaugeCircle, ShieldAlert, Box,
  Scaling, Earth, Grid3x3, Activity, ChartLine, Share2, Snowflake, Sparkles, Radio, Cable, Container,
  Clock, Columns3, RotateCw, Film, Cloud, PenLine, TrendingDown, Search, Fingerprint, BrainCircuit, Binary, ListOrdered, Route, UserCheck, GraduationCap,
  Layers, HardDrive, Minimize, Router, Gamepad, Cpu, Award, Medal, Inbox, Flame, Users, Table, TrendingUp, Sword, Settings,
  Scissors, GitBranch, CheckCircle2, Target, History, ShieldCheck, PlayCircle,
};

export interface NodeLiveStats {
  utilization: number;
  busy: number;
  slots: number;
  queueNow: number;
  processed: number;
}

type FlowNodeData = BuildsysNodeData & { live?: NodeLiveStats };
type FlowNode = Node<FlowNodeData>;
type FlowEdge = Edge<{ protocol?: string }>;

function toFlowNode(node: WorkspaceDocument["nodes"][number], selectedIds: string[], live?: NodeLiveStats): FlowNode {
  return {
    id: node.id,
    type: "buildsys",
    position: node.position,
    width: node.width,
    height: node.height,
    selected: selectedIds.includes(node.id),
    data: live ? { ...node.data, live } : node.data,
  } as FlowNode;
}

function toFlowEdge(edge: WorkspaceDocument["edges"][number]): FlowEdge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "buildsys",
    label: edge.data?.protocol,
    data: edge.data,
  } as FlowEdge;
}

function stripNode(node: FlowNode): WorkspaceDocument["nodes"][number] {
  const data = { ...node.data };
  delete data.live;
  return {
    id: node.id,
    type: "buildsys",
    position: node.position,
    width: node.width,
    height: node.height,
    data,
  };
}

const BuildsysNodeComponent = memo(function BuildsysNodeComponent({ id, data, selected }: NodeProps<FlowNode>) {
  const definition = getComponentDefinition(data.registryType);
  const Icon = ICONS[definition?.icon ?? "Box"] ?? Box;
  const live = data.live;
  const utilPct = live ? Math.round(live.utilization * 100) : 0;
  const hot = !!live && (live.utilization > 0.85 || live.queueNow >= 20);
  return (
    <div
      className="buildsys-node"
      data-selected={selected || undefined}
      data-hot={hot || undefined}
      title={data.label}
      aria-label={`${data.label}, ${definition?.category ?? ""}${live ? `, ${utilPct}% busy, queue ${live.queueNow}` : ""}`}
    >
      <Handle type="target" position={Position.Left} id="target" className="buildsys-handle" />
      <span className="buildsys-node-main">
        <span className="buildsys-node-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.75} /></span>
        <span className="buildsys-node-text">
          <span className="buildsys-node-label">{data.label}</span>
          <span className="buildsys-node-kind">{definition?.name ?? data.registryType}</span>
        </span>
        <span className="buildsys-category-dot" aria-hidden="true" />
      </span>
      <span className="buildsys-node-live">
        {live ? (
          <>
            <span className="buildsys-node-live-row">
              <strong className="code-value">{utilPct}% busy</strong>
              <span className="code-value">queue {live.queueNow} · done {live.processed.toLocaleString()}</span>
            </span>
            <span className="buildsys-node-bar" aria-hidden="true">
              <span className="buildsys-node-bar-fill" data-hot={hot || undefined} style={{ width: `${Math.min(100, utilPct)}%` }} />
            </span>
          </>
        ) : (
          <span className="buildsys-node-live-row buildsys-node-info-row">
            <span className="buildsys-node-info">{data.resources.latencyMs > 0 ? `${data.resources.latencyMs} ms · ×${data.resources.replicas}` : (data.resources.capacity || definition?.category || "")}</span>
          </span>
        )}
      </span>
      <Handle type="source" position={Position.Right} id="source" className="buildsys-handle" />
      <span className="sr-only">{id}</span>
    </div>
  );
});

function BuildsysEdgeComponent({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, selected, markerEnd }: EdgeProps<FlowEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  });
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: selected ? "var(--color-accent)" : "var(--color-text-secondary)",
          strokeWidth: selected ? 2 : 1.5,
        }}
      />
      {label ? (
        <EdgeLabelRenderer>
          <div className="buildsys-edge-label" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const nodeTypes = { buildsys: BuildsysNodeComponent };
const edgeTypes = { buildsys: BuildsysEdgeComponent };
const defaultEdgeOptions = { markerEnd: { type: MarkerType.ArrowClosed } };
const SNAP_GRID: [number, number] = [16, 16];

export type BuildsysFlowInstance = ReactFlowInstance<FlowNode, FlowEdge>;

interface CanvasProps {
  document: WorkspaceDocument;
  selectedIds: string[];
  containerRef: RefObject<HTMLDivElement | null>;
  flowRef: RefObject<BuildsysFlowInstance | null>;
  zoomLabelRef: RefObject<HTMLSpanElement | null>;
  onSelect: (nodeIds: string[], edgeIds: string[]) => void;
  onCommitNodes: (nodes: WorkspaceDocument["nodes"]) => void;
  onCommitEdges: (edges: BuildsysEdge[]) => void;
  onAddNode: (type: string, position: { x: number; y: number }) => void;
  onConnectNodes: (edge: BuildsysEdge) => void;
  onDeleteNode: (id: string) => void;
  onDeleteEdge: (id: string) => void;
  onDuplicate: () => void;
  onLoadExample: () => void;
  notifyError: (message: string) => void;
  liveEdgeStatsRef?: RefObject<EdgeDotStatsFrame>;
  liveClock?: number;
  liveStatsById?: Record<string, NodeLiveStats>;
}

interface ContextState { x: number; y: number; kind: "node" | "edge" | "pane"; id?: string }

function CanvasInner(props: CanvasProps) {
  const { document: workspaceDocument, containerRef, flowRef, zoomLabelRef } = props;
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>(() => workspaceDocument.nodes.map((n) => toFlowNode(n, props.selectedIds)));
  const [flowEdges, setFlowEdges] = useState<FlowEdge[]>(() => workspaceDocument.edges.map(toFlowEdge));
  const [context, setContext] = useState<ContextState | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [containerWidth, setContainerWidth] = useState(0);
  const interactedRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const fitWithOffset = useCallback((instance?: BuildsysFlowInstance) => {
    const target = instance ?? flow;
    void target.fitView({ padding: 0.16, maxZoom: 1, duration: 0 }).then(() => {
      try {
        const vp = target.getViewport();
        target.setViewport({ ...vp, y: vp.y + 40 }, { duration: 0 });
      } catch { /* viewport not ready yet */ }
    }).catch(() => undefined);
  }, [flow]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: number | undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setContainerWidth(width);
      if (width > 0 && !interactedRef.current) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => fitWithOffset(), 120);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [containerRef, fitWithOffset]);
  const propsRef = useRef(props);
  useEffect(() => { propsRef.current = props; });
  const flowNodesRef = useRef(flowNodes);
  useEffect(() => { flowNodesRef.current = flowNodes; }, [flowNodes]);

  useEffect(() => { flowRef.current = flow; }, [flow, flowRef]);

  const [prevNodesSource, setPrevNodesSource] = useState(workspaceDocument.nodes);
  if (prevNodesSource !== workspaceDocument.nodes) {
    setPrevNodesSource(workspaceDocument.nodes);
    setFlowNodes(workspaceDocument.nodes.map((n) => toFlowNode(n, props.selectedIds)));
  }
  const [prevEdgesSource, setPrevEdgesSource] = useState(workspaceDocument.edges);
  if (prevEdgesSource !== workspaceDocument.edges) {
    setPrevEdgesSource(workspaceDocument.edges);
    setFlowEdges(workspaceDocument.edges.map(toFlowEdge));
  }
  const [prevLiveStats, setPrevLiveStats] = useState(props.liveStatsById);
  if (prevLiveStats !== props.liveStatsById) {
    setPrevLiveStats(props.liveStatsById);
    const stats = props.liveStatsById;
    const changed = flowNodes.some((node) => {
      const a = node.data.live;
      const b = stats?.[node.id];
      if (!a && !b) return false;
      if (!a || !b) return true;
      return Math.round(a.utilization * 100) !== Math.round(b.utilization * 100) || a.queueNow !== b.queueNow || a.processed !== b.processed;
    });
    if (changed) {
      setFlowNodes((current) => current.map((node) => {
        const base = { ...node.data };
        delete base.live;
        const live = stats?.[node.id];
        return { ...node, data: live ? { ...base, live } : base };
      }));
    }
  }

  useEffect(() => {
    if (!context) return;
    menuRef.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setContext(null); };
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as globalThis.Node)) setContext(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [context]);

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    setFlowNodes((nodes) => changes.applyTo(nodes));
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChangeset<FlowEdge>) => {
    setFlowEdges((edges) => changes.applyTo(edges));
  }, []);

  const validate = useCallback((connection: Connection | FlowEdge) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return false;
    const doc = propsRef.current.document;
    const s = doc.nodes.find((n) => n.id === connection.source);
    const t = doc.nodes.find((n) => n.id === connection.target);
    if (!s || !t) return false;
    return isValidConnection(s.data.registryType, t.data.registryType);
  }, []);

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    const latest = propsRef.current;
    if (!validate(connection)) {
      latest.notifyError("Those components cannot be connected. Try selecting a compatible target.");
      return;
    }
    const exists = latest.document.edges.some((e) => e.source === connection.source && e.target === connection.target);
    if (exists) {
      latest.notifyError("That connection already exists.");
      return;
    }
    latest.onConnectNodes(createBuildsysEdge(connection.source, connection.target, `edge-${Date.now()}-${Math.round(Math.random() * 1e6)}`));
  }, [validate]);

  const handleSelection = useCallback(({ nodes, edges }: { nodes: FlowNode[]; edges: FlowEdge[] }) => {
    propsRef.current.onSelect(nodes.map((n) => n.id), edges.map((e) => e.id));
  }, []);
  const handlePaneClick = useCallback(() => propsRef.current.onSelect([], []), []);
  const handleInit = useCallback((instance: BuildsysFlowInstance) => {
    flowRef.current = instance;
    fitWithOffset(instance);
  }, [flowRef, fitWithOffset]);

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropActive(false);
    const type = event.dataTransfer.getData("application/buildsys-component") || event.dataTransfer.getData("text/plain");
    if (!type) return;
    const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    props.onAddNode(type, position);
  };

  const commitDragged = useCallback(() => {
    propsRef.current.onCommitNodes(flowNodesRef.current.map(stripNode));
  }, []);

  const localZoom = useCallback((next: number) => {
    setZoomPct(Math.round(next * 100));
    if (zoomLabelRef.current) zoomLabelRef.current.textContent = `${Math.round(next * 100)}%`;
  }, [zoomLabelRef]);

  const menuItems = !context ? [] :
    context.kind === "pane" ? [{ label: "Load example architecture", id: "example" }] :
    context.kind === "edge" ? [{ label: "Delete connection", id: "delete-edge", danger: true }] :
    [
      { label: "Duplicate selected", id: "duplicate" },
      { label: "Delete selected", id: "delete-node", danger: true },
    ];

  const runMenuAction = (id: string) => {
    const latest = propsRef.current;
    if (id === "example") latest.onLoadExample();
    else if (id === "delete-edge" && context?.id) latest.onDeleteEdge(context.id);
    else if (id === "duplicate") latest.onDuplicate();
    else if (id === "delete-node" && context?.id) latest.onDeleteNode(context.id);
    setContext(null);
  };

  return (
    <div
      ref={containerRef}
      className="canvas-wrap"
      data-drop-active={dropActive || undefined}
      onPointerDownCapture={() => { interactedRef.current = true; }}
      onWheelCapture={() => { interactedRef.current = true; }}
      onDragOver={(e) => { e.preventDefault(); setDropActive(true); }}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDrop}
      aria-label="Architecture canvas"
    >
      <ReactFlow<FlowNode, FlowEdge>
        nodes={flowNodes}
        edges={flowEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={commitDragged}
        onConnect={onConnect}
        isValidConnection={validate}
        onInit={handleInit}
        onMove={(event, viewport) => { void event; localZoom(viewport.zoom); }}
        onSelectionChange={handleSelection}
        onPaneClick={handlePaneClick}
        onNodeContextMenu={(event, node) => { event.preventDefault(); propsRef.current.onSelect([node.id], []); setContext({ x: event.clientX, y: event.clientY, kind: "node", id: node.id }); }}
        onEdgeContextMenu={(event, edge) => { event.preventDefault(); setContext({ x: event.clientX, y: event.clientY, kind: "edge", id: edge.id }); }}
        onPaneContextMenu={(event) => { event.preventDefault(); setContext({ x: event.clientX, y: event.clientY, kind: "pane" }); }}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={defaultEdgeOptions}
        minZoom={0.25}
        maxZoom={4}
        snapToGrid={workspaceDocument.snapToGrid}
        snapGrid={SNAP_GRID}
        deleteKeyCode={null}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={["Meta", "Control"]}
        panOnDrag={[1, 2]}
        zoomOnScroll
        zoomOnPinch
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Lines} gap={32} size={1} color="var(--color-border)" className="buildsys-grid" />
        {containerWidth >= 560 ? (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor="var(--color-bg-raised)"
            nodeStrokeColor="var(--color-border)"
            maskColor="var(--color-scrim)"
            bgColor="var(--color-bg-surface)"
            className="buildsys-minimap"
            style={{ width: 132, height: 84, marginRight: 10, marginBottom: 10 }}
          />
        ) : null}
      </ReactFlow>

      <div className="canvas-controls" aria-label="Canvas controls">
        <ToolbarButton aria-label="Zoom in" onClick={() => flow.zoomIn({ duration: 0 })}><Plus /></ToolbarButton>
        <span className="canvas-zoom-value code-value" aria-label="Zoom level">{zoomPct}%</span>
        <ToolbarButton aria-label="Zoom out" onClick={() => flow.zoomOut({ duration: 0 })}><Minus /></ToolbarButton>
        <ToolbarButton aria-label="Fit view to contents" onClick={() => fitWithOffset()}><Maximize /></ToolbarButton>
      </div>

      {props.liveEdgeStatsRef ? (
        <CanvasErrorBoundary fallback={null}>
          <TrafficDots document={workspaceDocument} statsRef={props.liveEdgeStatsRef} clock={props.liveClock ?? 0} />
        </CanvasErrorBoundary>
      ) : null}

      {context ? (
        <div
          ref={menuRef}
          className="canvas-context-menu ui-menu-popup"
          role="menu"
          aria-label="Canvas actions"
          style={{ left: context.x, top: context.y, position: "fixed" }}
        >
          {menuItems.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className="ui-menu-item canvas-context-item"
              data-danger={item.danger || undefined}
              onClick={() => runMenuAction(item.id)}
            >
              {item.danger ? <Trash2 size={16} aria-hidden="true" /> : <CopyPlus size={16} aria-hidden="true" />}
              {item.label}
            </button>
          ))}
          <button type="button" role="menuitem" className="ui-menu-item canvas-context-item" onClick={() => setContext(null)}>
            <X size={16} aria-hidden="true" /> Close menu
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function BuildsysCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

