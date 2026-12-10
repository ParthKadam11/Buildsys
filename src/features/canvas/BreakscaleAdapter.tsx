"use client";

/**
 * Adapter between Archflow's workspace document and BreakScale's canvas.
 *
 * The canvas itself (rendering, pan/zoom, selection, connectors, traffic
 * dots, minimap, node cards) is BreakScale's, vendored under
 * `src/vendor/breakscale/` (MIT — see `src/vendor/breakscale/LICENSE`).
 * This file is the only seam: it maps our registry document to their
 * Topology, drives their Engine hot-swapped via setTopology (which
 * preserves runtime state across edits), and forwards gestures back as
 * Archflow document actions.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import "../../vendor/breakscale/tokens.css";
import Canvas from "../../vendor/breakscale/components/Canvas";
import { Engine } from "../../vendor/breakscale/sim/engine";
import { defaultConfig } from "../../vendor/breakscale/sim/presets";
import type { NodeKind, RouteStats, SimNode, SimSnapshot, Topology } from "../../vendor/breakscale/sim/types";
import type { WorkspaceDocument } from "../../lib/domain";

export interface BsMetrics {
  timeMs: number;
  p95: number;
  goodputRps: number;
  errorRate: number;
  totalRequests: number;
  totalFailed: number;
  nodes: SimSnapshot["nodes"];
}

export interface BreakscaleHandle {
  injectFault: (nodeId: string, kind: "crash" | "slow") => void;
  healAll: () => void;
  viewCenter: () => { x: number; y: number } | null;
}

const OUR_TO_THEIRS: Record<string, NodeKind> = {
  client: "client",
  "api-gateway": "apigateway",
  "load-balancer": "lb",
  server: "service",
  worker: "worker",
  serverless: "lambda",
  database: "db",
  "read-replica": "replica",
  cache: "cache",
  "message-queue": "queue",
  "stream-broker": "streambroker",
  "object-storage": "objectstore",
  cdn: "cdn",
  "rate-limiter": "ratelimiter",
  "circuit-breaker": "breaker",
};

const THEIRS_TO_OURS: Record<string, string> = Object.fromEntries(
  Object.entries(OUR_TO_THEIRS).map(([ours, theirs]) => [theirs, ours]),
);

export function theirKindFor(ourType: string): NodeKind | undefined {
  return OUR_TO_THEIRS[ourType];
}
export function ourTypeForTheirKind(kind: string): string | undefined {
  return THEIRS_TO_OURS[kind];
}

const CACHE_HIT: Record<string, number> = { LRU: 0.85, LFU: 0.9, TTL: 0.75 };

function buildTopology(
  document: WorkspaceDocument,
  trafficRps: number,
  timeoutMs: number,
  retries: number,
): Topology {
  const clients = document.nodes.filter((n) => n.data.registryType === "client");
  const perClientRps = clients.length > 0 ? trafficRps / clients.length : 0;
  const nodes: SimNode[] = document.nodes.map((node) => {
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const config = { ...defaultConfig(kind) };
    const cfg = node.data.config as Record<string, unknown>;
    if (node.data.resources.latencyMs > 0) config.serviceMs = node.data.resources.latencyMs;
    if (node.data.resources.replicas > 1) config.instances = node.data.resources.replicas;
    if (typeof cfg.replicas === "number" && cfg.replicas > 1) config.instances = Math.round(cfg.replicas);
    if (kind === "cache") {
      const eviction = typeof cfg.eviction === "string" ? cfg.eviction : "LRU";
      config.hitRate = CACHE_HIT[eviction] ?? 0.8;
    }
    if (kind === "client") config.rps = perClientRps;
    if (timeoutMs > 0 && kind !== "client") config.timeoutMs = timeoutMs;
    if (retries > 0 && kind !== "client") config.retries = retries;
    return { id: node.id, kind, label: node.data.label, x: node.position.x, y: node.position.y, config };
  });
  return {
    nodes,
    edges: document.edges.map((e) => ({ id: e.id, from: e.source, to: e.target, weight: 1 })),
  };
}

interface AdapterProps {
  document: WorkspaceDocument;
  selection: ReadonlySet<string>;
  running: boolean;
  speed: number;
  trafficRps: number;
  seed: number;
  timeoutMs: number;
  retries: number;
  durationSec: number;
  fitSignal: number;
  resetKey: number;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onMoveStart?: () => void;
  onMoveEnd?: () => void;
  onConnect: (fromId: string, toId: string) => void;
  onDeleteSelection: (nodeIds: readonly string[], edgeIds: readonly string[]) => void;
  onAddNodeByKind: (kind: NodeKind, x: number, y: number) => void;
  onRenameNode: (id: string, label: string) => void;
  onMetrics?: (m: BsMetrics) => void;
  onFinished?: () => void;
  visibleRef?: React.RefObject<HTMLElement | null>;
  /** Workspace actions rendered at the leading edge of the canvas zoom cluster. */
  zoomLeadingActions?: ReactNode;
}

export const BreakscaleAdapter = forwardRef<BreakscaleHandle, AdapterProps>(function BreakscaleAdapter(props, ref) {
  const { document: doc, running, speed, seed, durationSec, resetKey } = props;
  const engineRef = useRef<Engine | null>(null);
  const injectedRef = useRef(new Set<string>());
  const finishedRef = useRef(false);
  const viewCenterRef = useRef<(() => { x: number; y: number }) | null>(null);
  const speedRef = useRef(speed);
  const [snap, setSnap] = useState<SimSnapshot | null>(null);
  const [routes, setRoutes] = useState<RouteStats[]>([]);

  useEffect(() => { speedRef.current = speed; }, [speed]);

  const topology = useMemo(
    () => buildTopology(doc, props.trafficRps, props.timeoutMs, props.retries),
    [doc, props.trafficRps, props.timeoutMs, props.retries],
  );

  // Engine identity follows structure/config, not positions or labels:
  // setTopology hot-swaps while preserving runtime state and faults.
  const engineSignature = useMemo(
    () => JSON.stringify({
      nodes: topology.nodes.map((n) => ({ id: n.id, kind: n.kind, config: n.config })),
      edges: topology.edges,
    }),
    [topology],
  );
  const topologyRef = useRef(topology);
  topologyRef.current = topology;

  useEffect(() => {
    const engineTopology = topologyRef.current;
    if (!engineRef.current) {
      const engine = new Engine(engineTopology, seed);
      engine.setEdgeOutcomes(true);
      engineRef.current = engine;
    } else {
      engineRef.current.setTopology(engineTopology);
    }
    finishedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineSignature]);

  useEffect(() => {
    if (resetKey === 0) return;
    const engine = new Engine(topologyRef.current, seed);
    engine.setEdgeOutcomes(true);
    engineRef.current = engine;
    injectedRef.current.clear();
    finishedRef.current = false;
    setSnap(null);
    setRoutes([]);
  }, [resetKey, seed]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let lastTs = performance.now();
    let lastSnapAt = 0;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      const engine = engineRef.current;
      if (!engine) return;
      const dt = Math.min(100, ts - lastTs);
      lastTs = ts;
      try {
        engine.advance(dt * speedRef.current);
      } catch (error) {
        console.error("[archflow] breakscale engine error contained:", error);
        return;
      }
      if (ts - lastSnapAt > 150) {
        lastSnapAt = ts;
        const next = engine.snapshot();
        setSnap(next);
        try {
          setRoutes(engine.routes());
        } catch {
          setRoutes([]);
        }
        props.onMetrics?.({
          timeMs: next.system.timeMs,
          p95: next.system.p95,
          goodputRps: next.system.goodputRps,
          errorRate: next.system.errorRate,
          totalRequests: next.system.totalRequests,
          totalFailed: next.system.totalFailed,
          nodes: next.nodes,
        });
        if (!finishedRef.current && next.system.timeMs >= durationSec * 1000) {
          finishedRef.current = true;
          props.onFinished?.();
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const readOutcomes = useCallback((edgeId: string, out: Float64Array) => {
    return engineRef.current?.readEdgeOutcomes(edgeId, out) ?? false;
  }, []);

  useImperativeHandle(ref, () => ({
    injectFault(nodeId, kind) {
      const engine = engineRef.current;
      if (!engine) return;
      engine.injectFailure(nodeId, kind, kind === "slow" ? { factor: 5 } : {});
      injectedRef.current.add(nodeId);
    },
    healAll() {
      const engine = engineRef.current;
      if (!engine) return;
      for (const id of injectedRef.current) engine.clearFailure(id);
      injectedRef.current.clear();
    },
    viewCenter() {
      return viewCenterRef.current?.() ?? null;
    },
  }));

  return (
    <Canvas
      topology={topology}
      snapshot={snap}
      routes={routes}
      readOutcomes={readOutcomes}
      selectedIds={props.selection}
      onSelectionChange={props.onSelectionChange}
      onMoveNode={props.onMoveNode}
      onMoveStart={props.onMoveStart}
      onMoveEnd={props.onMoveEnd}
      onConnect={props.onConnect}
      onDeleteSelection={props.onDeleteSelection}
      onDropNode={props.onAddNodeByKind}
      onRename={props.onRenameNode}
      viewCenterRef={viewCenterRef}
      fitSignal={props.fitSignal}
      visibleRef={props.visibleRef}
      zoomLeadingActions={props.zoomLeadingActions}
    />
  );
});
