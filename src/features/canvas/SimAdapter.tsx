"use client";

/**
 * Adapter between Buildsys's workspace document and the vendored engine's canvas.
 *
 * The canvas itself (rendering, pan/zoom, selection, connectors, traffic
 * dots, minimap, node cards) is the vendored engine's, vendored under
 * `src/vendor/sim/` (MIT - see `src/vendor/sim/LICENSE`).
 * This file is the only seam: it maps our registry document to their
 * Topology, drives their Engine hot-swapped via setTopology (which
 * preserves runtime state across edits), and forwards gestures back as
 * Buildsys document actions.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import "../../vendor/sim/tokens.css";
import Canvas, { nodeHOf, nodeWOf, readoutFor, sourceBacklogs, SPARK_LEN } from "../../vendor/sim/components/Canvas";
import { Engine } from "../../vendor/sim/sim/engine";
import { SpeedMeter, advanceAtSpeed, shortfall, type Speed } from "../../vendor/sim/speed";
import type { FailureKind, FailureOpts, NodeKind, RouteStats, SimSnapshot } from "../../vendor/sim/sim/types";
import { publishLiveFeed } from "./liveFeed";
import { setDoubleChargeReader, setOldReadReader } from "../../vendor/sim/learn/exampleTask";
import { currentFinding, spotlightOf, type Finding } from "../../vendor/sim/learn/finding";
import { doubleChargesAt } from "../../vendor/sim/learn/interview/doubleCharges";
import { oldReadsAt } from "../../vendor/sim/learn/interview/oldReads";
import type { WorkspaceDocument } from "../../lib/domain";
import { buildTopology, GROUP_DRAWER_H, sectionsForGroups } from "../../lib/sim/topology";
import type { Section } from "../../vendor/sim/sim/annotations";
import { useWorkspaceStore } from "../../store/workspace";
import { setPreference } from "../../vendor/sim/content/preferences";

export { ourTypeForTheirKind, theirKindFor } from "../../lib/sim/topology";

export interface SimMetrics {
  timeMs: number;
  p95: number;
  goodputRps: number;
  offeredRps: number;
  /** Windowed lost rate (offered × failing share), not a lifetime average. */
  lostRps: number;
  errorRate: number;
  totalRequests: number;
  totalFailed: number;
  nodes: SimSnapshot["nodes"];
  /** Measured speed when the machine cannot sustain the chosen one (upstream shortfall). */
  achievedSpeed: number | null;
}

export interface SimHandle {
  injectFault: (nodeId: string, kind: "crash" | "slow") => void;
  /** Any vendor fault with its options, as lessons and tasks inject them. */
  injectFailure: (nodeId: string, kind: FailureKind, opts?: FailureOpts) => void;
  healAll: () => void;
  viewCenter: () => { x: number; y: number } | null;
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
  fitSignal: number;
  resetKey: number;
  /** Bumped to restart the run on a fresh engine without remounting the canvas. */
  runKey?: number;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onResizeNode?: (id: string, w: number, h: number) => void;
  onMoveStart?: () => void;
  onMoveEnd?: () => void;
  onGroupFrames?: (frames: Record<string, { x: number; y: number; width: number; height: number }>) => void;
  onRenameGroup?: (id: string, label: string) => void;
  onConnect: (fromId: string, toId: string) => void;
  onDeleteSelection: (nodeIds: readonly string[], edgeIds: readonly string[]) => void;
  onAddNodeByKind: (kind: NodeKind, x: number, y: number) => void;
  onRenameNode: (id: string, label: string) => void;
  onMetrics?: (m: SimMetrics) => void;
  visibleRef?: React.RefObject<HTMLElement | null>;
  /** Workspace actions rendered at the leading edge of the canvas zoom cluster. */
  zoomLeadingActions?: ReactNode;
  /** "Find the problem" answer: the canvas rings its part while it stands. */
  finding?: Finding | null;
}

export const SimAdapter = forwardRef<SimHandle, AdapterProps>(function SimAdapter(props, ref) {
  const { document: doc, running, speed, seed, resetKey } = props;
  const engineRef = useRef<Engine | null>(null);
  const injectedRef = useRef(new Set<string>());
  const viewCenterRef = useRef<(() => { x: number; y: number }) | null>(null);
  const speedRef = useRef(speed);
  const [snap, setSnap] = useState<SimSnapshot | null>(null);
  const [routes, setRoutes] = useState<RouteStats[]>([]);
  // Per-node sparkline history, copied from upstream App.tsx: ring buffers
  // sampled on the engine clock (1Hz x 60), NaN = not yet sampled.
  const sparkRef = useRef(new Map<string, Float32Array>());
  const sparkTickRef = useRef(-1);
  const [sparkData, setSparkData] = useState<ReadonlyMap<string, Float32Array>>(() => new Map());



  useEffect(() => { speedRef.current = speed; }, [speed]);

  // Stable metrics publisher (latest callback via ref): used by the frame
  // loop and by the change-kick below, so both paths publish identically.
  const onMetricsRef = useRef(props.onMetrics);
  onMetricsRef.current = props.onMetrics;
  const runningRef = useRef(running);
  runningRef.current = running;
  const lastKickRef = useRef(0);
  const metricsRef = useRef<SimMetrics | null>(null);
  const publishSnapshot = useCallback((engine: Engine, achievedSpeed?: number | null) => {
    const next = engine.snapshot();
    setSnap(next);
    try {
      setRoutes(engine.routes());
    } catch {
      setRoutes([]);
    }
    const metrics: SimMetrics = {
      timeMs: next.system.timeMs,
      p95: next.system.p95,
      goodputRps: next.system.goodputRps,
      offeredRps: next.system.offeredRps,
      // Offered x failing share, not offered - goodput: the gap also counts
      // requests still in flight (queued, about to succeed), which read as
      // "lost" during any saturation build-up while failing stayed 0%.
      lostRps: next.system.offeredRps * next.system.errorRate,
      errorRate: next.system.errorRate,
      totalRequests: next.system.totalRequests,
      totalFailed: next.system.totalFailed,
      nodes: next.nodes,
      achievedSpeed: achievedSpeed ?? null,
    };
    metricsRef.current = metrics;
    // Publish in the same turn as the canvas snapshot so the transport
    // figures and the cards describe one engine moment.
    publishLiveFeed({ topology: topologyRef.current, snapshot: next, metrics });
    onMetricsRef.current?.(metrics);
  }, []);

  // The canvas reads snap from its own preference store; mirror the
  // document flag so the Snap toggle in the topbar actually steers it.
  useEffect(() => {
    setPreference("snapToGrid", doc.snapToGrid);
  }, [doc.snapToGrid]);

  const topology = useMemo(
    () => buildTopology(doc, { trafficRps: props.trafficRps, timeoutMs: props.timeoutMs, retries: props.retries, seed }),
    [doc, props.trafficRps, props.timeoutMs, props.retries, seed],
  );
  const [liveFrames, setLiveFrames] = useState<Record<string, { x: number; y: number; width: number; height: number }>>({});
  const liveFramesRef = useRef(liveFrames);
  liveFramesRef.current = liveFrames;
  const memberSize = useCallback((node: WorkspaceDocument["nodes"][number]) => {
    const sim = topology.nodes.find((n) => n.id === node.id);
    return {
      width: sim ? nodeWOf(sim) : (node.width ?? 216),
      height: (sim ? nodeHOf(sim) : (node.height ?? 104)) + GROUP_DRAWER_H,
    };
  }, [topology.nodes]);
  const framedDoc = useCallback((source: WorkspaceDocument, frames: typeof liveFrames) => {
    if (!source.groups?.length) return source;
    return {
      ...source,
      groups: source.groups.map((group) => {
        const live = frames[group.id];
        return live ? { ...group, ...live } : group;
      }),
    };
  }, []);

  /* Transient drag positions (written per pointermove without touching the
     document): applied only to the render topology, so drags re-render just
     this adapter + canvas - never the workspace tree - and the engine
     topology/signature stay stable until the drop commits. */
  const dragPositions = useWorkspaceStore((s) => s.dragPositions);
  const renderTopology = useMemo(() => {
    if (!Object.keys(dragPositions).length) return topology;
    const nodes = topology.nodes.map((n) => {
      const p = dragPositions[n.id];
      return p ? { ...n, x: p.x, y: p.y } : n;
    });
    const dragged = {
      ...doc,
      nodes: doc.nodes.map((n) => {
        const p = dragPositions[n.id];
        return p ? { ...n, position: { x: p.x, y: p.y } } : n;
      }),
    };
    const sections = sectionsForGroups(framedDoc(dragged, liveFrames), memberSize);
    return {
      ...topology,
      nodes,
      ...(sections.length > 0 ? { annotations: sections } : {}),
    };
  }, [topology, dragPositions, doc, framedDoc, memberSize, liveFrames]);

  const renderTopologyWithGroups = useMemo(() => {
    if (Object.keys(dragPositions).length) return renderTopology;
    const sections = sectionsForGroups(framedDoc(doc, liveFrames), memberSize);
    if (sections.length === 0) return topology;
    return { ...topology, annotations: sections };
  }, [renderTopology, dragPositions, doc, framedDoc, memberSize, topology, liveFrames]);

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
  const prevStructureRef = useRef<string | null>(null);
  const prevConfigById = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const engineTopology = topologyRef.current;
    const structureKey = JSON.stringify({
      nodes: engineTopology.nodes.map((n) => ({ id: n.id, kind: n.kind })),
      edges: engineTopology.edges,
    });
    const configById = new Map(engineTopology.nodes.map((n) => [n.id, JSON.stringify(n.config)] as const));
    const existedBefore = !!engineRef.current;
    if (!engineRef.current) {
      const engine = new Engine(engineTopology);
      engine.setEdgeOutcomes(true);
      engine.startOpLog();
      engineRef.current = engine;
    } else if (prevStructureRef.current === structureKey) {
      // Config-only difference (e.g. the traffic slider): patch configs in
      // place like upstream's Inspector, preserving runtime state exactly.
      for (const node of engineTopology.nodes) {
        if (prevConfigById.current.get(node.id) !== configById.get(node.id)) {
          engineRef.current.updateNodeConfig(node.id, node.config);
        }
      }
    } else {
      engineRef.current.setTopology(engineTopology);
    }
    prevStructureRef.current = structureKey;
    prevConfigById.current = configById;
    // Fast reactivity while paused/idle (upstream keeps its sim responding
    // continuously): a config or structure change kicks the engine forward
    // by the real elapsed time since the last kick (clamped) and publishes
    // a snapshot immediately, so meters, health colours and dots react to
    // slider/inspector edits within a frame instead of only after Play.
    // While running, the frame loop already advances + publishes at 10Hz.
    if (existedBefore && !runningRef.current) {
      const engine = engineRef.current;
      if (engine) {
        const now = performance.now();
        const dt = Math.min(250, Math.max(0, now - lastKickRef.current));
        lastKickRef.current = now;
        try {
          if (dt > 0) engine.advance(dt);
          publishSnapshot(engine);
        } catch (error) {
          console.error("[buildsys] sim engine error contained:", error);
        }
      }
    }
  }, [engineSignature, publishSnapshot]);

  useEffect(() => {
    if (!snap) return;
    const tick = Math.floor(snap.system.timeMs / 1000);
    if (tick === sparkTickRef.current) return;
    const rewound = tick < sparkTickRef.current;
    sparkTickRef.current = tick;
    const prev = sparkRef.current;
    const next = new Map<string, Float32Array>();
    const backlogs = sourceBacklogs(topology, snap.nodes);
    for (const n of topology.nodes) {
      const st = snap.nodes[n.id];
      const old = rewound ? undefined : prev.get(n.id);
      const buf = new Float32Array(SPARK_LEN).fill(Number.NaN);
      if (old) buf.set(old.subarray(1));
      buf[SPARK_LEN - 1] = st ? readoutFor(n.kind, st, n.config, backlogs.get(n.id) ?? 0).spark : 0;
      next.set(n.id, buf);
    }
    sparkRef.current = next;
    setSparkData(next);
  }, [snap, topology]);

  useEffect(() => {
    publishLiveFeed({ topology, snapshot: snap, metrics: snap ? metricsRef.current : null });
  }, [topology, snap]);

  const runKey = props.runKey ?? 0;
  // Lesson probes for double charges / old reads read the engine's op log;
  // register the host readers once (they follow engineRef, so hot-swaps and
  // fresh engines are picked up without re-registering).
  useEffect(() => {
    setDoubleChargeReader((snap) => {
      const engine = engineRef.current;
      return engine ? doubleChargesAt(engine, snap.system.timeMs) : null;
    });
    setOldReadReader((snap) => {
      const engine = engineRef.current;
      return engine ? oldReadsAt(engine, snap.system.timeMs) : null;
    });
    return () => {
      setDoubleChargeReader(null);
      setOldReadReader(null);
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0 && runKey === 0) return;
    const engine = new Engine(topologyRef.current);
    engine.setEdgeOutcomes(true);
    engine.startOpLog();
    engineRef.current = engine;
    injectedRef.current.clear();
    prevStructureRef.current = null;
    prevConfigById.current = new Map(
      topologyRef.current.nodes.map((n) => [n.id, JSON.stringify(n.config)] as const),
    );
    setSnap(null);
    setRoutes([]);
    metricsRef.current = null;
  }, [resetKey, seed, runKey]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    let sinceSnapshot = 0;
    let cancelled = false;
    const meter = new SpeedMeter();
    let achieved: number | null = null;
    const frame = (now: number) => {
      if (cancelled) return;
      raf = requestAnimationFrame(frame);
      const dt = now - last;
      last = now;
      const engine = engineRef.current;
      if (!engine) return;
      // Clamp so a long tab-away does not replay minutes of simulated time.
      const frameMs = Math.min(dt, 100);
      const s = speedRef.current as Speed;
      try {
        if (s === 1) {
          engine.advance(frameMs);
        } else {
          const done = advanceAtSpeed((d) => engine.advance(d), frameMs, s, () => performance.now());
          const measured = meter.add(done, frameMs);
          if (measured !== null) achieved = shortfall(s, measured);
        }
      } catch (error) {
        console.error("[buildsys] sim engine error contained:", error);
        return;
      }
      // Canvas cards and live figures share this snapshot. 50ms keeps the
      // numbers on the same beat as the wires without re-rendering Workspace.
      sinceSnapshot += dt;
      if (sinceSnapshot >= 50) {
        sinceSnapshot = 0;
        publishSnapshot(engine, achieved);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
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
    injectFailure(nodeId, kind, opts) {
      const engine = engineRef.current;
      if (!engine) return;
      engine.injectFailure(nodeId, kind, opts ?? {});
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

  const current = currentFinding(props.finding ?? null, topology, snap);

  return (
    <Canvas
      topology={renderTopologyWithGroups}
      snapshot={snap}
      spotlightId={spotlightOf(current)}
      spotlightKey={current?.atMs ?? null}
      routes={routes}
      readOutcomes={readOutcomes}
      selectedIds={props.selection}
      onSelectionChange={props.onSelectionChange}
      onMoveNode={props.onMoveNode}
      onResizeNode={props.onResizeNode}
      onMoveStart={props.onMoveStart}
      onMoveEnd={() => {
        const frames = liveFramesRef.current;
        if (Object.keys(frames).length > 0) props.onGroupFrames?.(frames);
        setLiveFrames({});
        props.onMoveEnd?.();
      }}
      onMoveAnnotation={(id, x, y) => {
        const section = (renderTopologyWithGroups.annotations ?? []).find((a): a is Section => a.kind === "section" && a.id === id);
        if (!section) return;
        setLiveFrames((prev) => ({ ...prev, [id]: { x, y, width: section.width, height: section.height } }));
      }}
      onResizeSection={(id, x, y, w, h) => {
        setLiveFrames((prev) => ({ ...prev, [id]: { x, y, width: w, height: h } }));
      }}
      onEditSectionLabel={(id, label) => props.onRenameGroup?.(id, label)}
      onConnect={props.onConnect}
      onDeleteSelection={props.onDeleteSelection}
      onDropNode={props.onAddNodeByKind}
      onRename={props.onRenameNode}
      viewCenterRef={viewCenterRef}
      fitSignal={props.fitSignal}
      visibleRef={props.visibleRef}
      zoomLeadingActions={props.zoomLeadingActions}
      spark={sparkData}
    />
  );
});
