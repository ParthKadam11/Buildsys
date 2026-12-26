"use client";

import Link from "next/link";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Activity,
  Award,
  Binary,
  Box,
  BrainCircuit,
  Cable,
  ChartLine,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Cog,
  Columns3,
  Container,
  Copy,
  Cpu,
  Database,
  Earth,
  Ellipsis,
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
  Magnet,
  Medal,
  Minimize,
  Monitor,
  Network,
  PackageOpen,
  Pause,
  PenLine,
  Play,
  PlayCircle,
  Radio,
  Rocket,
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
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  Waypoints,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { BrandMark } from "../../components/brand/BrandMark";
import { MorphText } from "../../components/ui/morph-text";
import { componentRegistry } from "../../lib/registry";
import { routeEdge } from "../../vendor/sim/components/edgeRoute";
import { HERO_DEFAULT_RPS, type HeroNodeId, type HeroPoint } from "./heroPoints";
import LibrarySection from "./LibrarySection";
import McpSection from "./McpSection";
import LearnSection from "./LearnSection";
import FaqSection from "./FaqSection";
import Footer from "./Footer";
import Navbar from "./Navbar";

const MCP_LINK = "https://mcp.buildsys.xyz";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

interface ShotNode {
  id: string;
  type: string;
  name: string;
  icon: LucideIcon;
  cx: number;
  cy: number;
  hideOnSmall?: boolean;
}

const SHOT_NODES: ReadonlyArray<ShotNode> = [
  { id: "client", type: "client", name: "Client", icon: Monitor, cx: 14, cy: 42 },
  { id: "server", type: "server", name: "Server", icon: Server, cx: 50, cy: 56 },
  { id: "database", type: "database", name: "Database", icon: Database, cx: 86, cy: 42 },
];

const formatShotRate = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n));

export const SHOT_ICONS: Record<string, LucideIcon> = {
  Monitor,
  Network,
  Waypoints,
  Server,
  Cog,
  Zap,
  Database,
  Copy,
  Gauge,
  ListEnd,
  Workflow,
  PackageOpen,
  Globe2,
  GaugeCircle,
  ShieldAlert,
  Box,
  Scaling,
  Earth,
  Grid3x3,
  Activity,
  ChartLine,
  Share2,
  Snowflake,
  Sparkles,
  Radio,
  Cable,
  Container,
  Clock,
  Columns3,
  RotateCw,
  Film,
  Cloud,
  PenLine,
  TrendingDown,
  Search,
  Fingerprint,
  BrainCircuit,
  Binary,
  ListOrdered,
  Route,
  UserCheck,
  GraduationCap,
  Layers,
  HardDrive,
  Minimize,
  Router,
  Gamepad,
  Cpu,
  Award,
  Medal,
  Inbox,
  Flame,
  Users,
  Table,
  TrendingUp,
  Sword,
  Settings,
  Scissors,
  GitBranch,
  CheckCircle2,
  Target,
  History,
  ShieldCheck,
  PlayCircle,
};

const LIBRARY_ROWS = componentRegistry.map((entry) => ({
  type: entry.type,
  name: entry.name,
  icon: SHOT_ICONS[entry.icon] ?? Box,
}));

function ProductShot({ points }: { points: HeroPoint[] }) {
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState("server");
  const defaultIndex = Math.max(0, points.findIndex((p) => p.rps === HERO_DEFAULT_RPS));
  const [loadIndex, setLoadIndex] = useState(defaultIndex);
  const lastIndex = Math.max(0, points.length - 1);
  const point = points[Math.min(loadIndex, lastIndex)];
  const loadPct = lastIndex > 0 ? (loadIndex / lastIndex) * 100 : 0;
  const readout = (id: string) => (point ? `${formatShotRate(point.perSec[id as HeroNodeId] ?? 0)}/s` : "-");
  const utilOf = (id: string) => point?.util[id as HeroNodeId] ?? 0;
  const strained = (id: string) => !!point && point.failingPct >= 1 && point.bottleneck === id;
  const selectedDef = componentRegistry.find((entry) => entry.type === selected);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0, nodeWidth: 0, nodeHeight: 0 });

  useIsomorphicLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const node = el.querySelector<HTMLElement>(".landing-shot-node");
      setCanvasSize({
        width: rect.width,
        height: rect.height,
        nodeWidth: node?.offsetWidth ?? 0,
        nodeHeight: node?.offsetHeight ?? 0,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const sliderRef = useRef<HTMLDivElement>(null);
  const sliderDragRef = useRef(false);

  const setLoadFromClientX = (clientX: number) => {
    const rect = sliderRef.current?.getBoundingClientRect();
    if (!rect || lastIndex === 0) return;
    const f = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setLoadIndex(Math.round(f * lastIndex));
  };

  const onSliderPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    sliderDragRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setLoadFromClientX(event.clientX);
  };

  const onSliderPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!sliderDragRef.current) return;
    setLoadFromClientX(event.clientX);
  };

  const onSliderPointerEnd = () => {
    sliderDragRef.current = false;
  };

  const onSliderKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 3 : 1;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      setLoadIndex((value) => Math.max(0, value - step));
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      setLoadIndex((value) => Math.min(lastIndex, value + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setLoadIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setLoadIndex(lastIndex);
    }
  };
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() =>
    Object.fromEntries(SHOT_NODES.map((node) => [node.id, { x: node.cx, y: node.cy }])),
  );
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; startCx: number; startCy: number } | null>(null);
  const pendingRef = useRef<Record<string, { x: number; y: number }> | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const clampCenter = (x: number, y: number) => ({
    x: Math.max(9, Math.min(91, x)),
    y: Math.max(16, Math.min(84, y)),
  });

  const applyPosition = (id: string, pos: { x: number; y: number }) => {
    pendingRef.current = { ...pendingRef.current, [id]: pos };
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (pendingRef.current) {
        const pending = pendingRef.current;
        pendingRef.current = null;
        setPositions((prev) => ({ ...prev, ...pending }));
      }
    });
  };

  const onNodePointerDown = (event: PointerEvent<HTMLButtonElement>, node: ShotNode) => {
    if (event.button !== 0) return;
    setSelected(node.type);
    event.currentTarget.setPointerCapture(event.pointerId);
    const current = positions[node.id] ?? { x: node.cx, y: node.cy };
    dragRef.current = { id: node.id, startX: event.clientX, startY: event.clientY, startCx: current.x, startCy: current.y };
  };

  const onNodePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!drag || !rect) return;
    applyPosition(
      drag.id,
      clampCenter(
        drag.startCx + ((event.clientX - drag.startX) / rect.width) * 100,
        drag.startCy + ((event.clientY - drag.startY) / rect.height) * 100,
      ),
    );
  };

  const onNodePointerEnd = () => {
    dragRef.current = null;
  };

  const onNodeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, node: ShotNode) => {
    const step = event.shiftKey ? 5 : 2;
    const current = positions[node.id] ?? { x: node.cx, y: node.cy };
    let pos: { x: number; y: number } | null = null;
    if (event.key === "ArrowLeft") pos = clampCenter(current.x - step, current.y);
    else if (event.key === "ArrowRight") pos = clampCenter(current.x + step, current.y);
    else if (event.key === "ArrowUp") pos = clampCenter(current.x, current.y - step);
    else if (event.key === "ArrowDown") pos = clampCenter(current.x, current.y + step);
    if (!pos) return;
    event.preventDefault();
    setSelected(node.type);
    applyPosition(node.id, pos);
  };

  return (
    <div className="landing-shot">
      <div className="landing-shot-top">
        <span className="landing-shot-brand">
          <BrandMark size={16} />
          Buildsys
        </span>
        <span className="landing-shot-transport">
          <span className="landing-shot-transport-load">
            Load <strong>{point ? `${formatShotRate(point.rps)} req/s` : "-"}</strong>
          </span>
          <div
            className="landing-shot-slider"
            ref={sliderRef}
            role="slider"
            tabIndex={0}
            aria-label="Offered load preview"
            aria-valuemin={points[0]?.rps ?? 0}
            aria-valuemax={points[lastIndex]?.rps ?? 0}
            aria-valuenow={point?.rps ?? 0}
            aria-valuetext={point ? `${point.rps} requests per second` : "No measurements"}
            style={{ "--shot-load": `${loadPct}%` } as CSSProperties}
            onPointerDown={onSliderPointerDown}
            onPointerMove={onSliderPointerMove}
            onPointerUp={onSliderPointerEnd}
            onPointerCancel={onSliderPointerEnd}
            onKeyDown={onSliderKeyDown}
          >
            <span />
          </div>
          <span className="landing-shot-metric">
            p95 <strong>{point ? `${point.p95Ms} ms` : "-"}</strong>
          </span>
          <span className="landing-shot-metric shot-hide-sm">
            failing <strong>{point ? `${point.failingPct.toFixed(1)}%` : "-"}</strong>
          </span>
          <button
            type="button"
            className="landing-shot-play"
            aria-label={playing ? "Stop traffic animation" : "Animate traffic"}
            aria-pressed={playing}
            onClick={() => setPlaying((value) => !value)}
          >
            {playing ? <Pause size={10} /> : <Play size={10} />}
          </button>
        </span>
        <span className="landing-shot-actions">
          <Magnet size={13} />
          <Ellipsis size={13} />
        </span>
      </div>
      <div className="landing-shot-body">
        <div className="landing-shot-side">
          <span className="landing-shot-label">Library</span>
          <span className="landing-shot-search">
            <Search size={12} />
            Search
          </span>
          <div className="landing-shot-rows" role="group" aria-label="Component library list" tabIndex={0}>
            {LIBRARY_ROWS.map((row) => {
              const Icon = row.icon;
              return (
                <span key={row.type} className="landing-shot-row">
                  <span className="landing-shot-row-chip">
                    <Icon size={10} />
                  </span>
                  <span className="landing-shot-row-name">{row.name}</span>
                </span>
              );
            })}
          </div>
        </div>
        <div className="landing-shot-canvas" ref={canvasRef} data-playing={playing || undefined}>
          <svg
            className="landing-shot-wires"
            viewBox={canvasSize.width ? `0 0 ${canvasSize.width} ${canvasSize.height}` : undefined}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="landing-shot-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="3"
                markerHeight="3"
                orient="auto-start-reverse"
              >
                <path d="M0 0L10 5L0 10z" fill="var(--color-text-secondary)" opacity="0.65" />
              </marker>
            </defs>
            {SHOT_NODES.slice(1).map((node, edgeIndex) => {
              const from = SHOT_NODES[edgeIndex];
              if (!canvasSize.width) return null;
              const a = positions[from.id] ?? { x: from.cx, y: from.cy };
              const b = positions[node.id] ?? { x: node.cx, y: node.cy };
              const w = canvasSize.width;
              const h = canvasSize.height;
              const nodeW = canvasSize.nodeWidth || Math.min(140, Math.max(88, w * 0.18));
              const nodeH = canvasSize.nodeHeight || 52;
              const rectAt = (p: { x: number; y: number }) => ({
                x: (p.x / 100) * w - nodeW / 2,
                y: (p.y / 100) * h - nodeH / 2,
                w: nodeW,
                h: nodeH,
              });
              const route = routeEdge(rectAt(a), rectAt(b));
              const path = route.d;
              const label = readout(node.id);
              const hide = from.hideOnSmall || node.hideOnSmall;
              return (
                <g key={node.id} className={hide ? "shot-edge-hide" : undefined}>
                  <path
                    className="landing-shot-wire"
                    d={path}
                    fill="none"
                    stroke="var(--color-text-secondary)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.75"
                    markerEnd="url(#landing-shot-arrow)"
                  />
                  <path
                    className="landing-shot-flowline"
                    d={path}
                    fill="none"
                    stroke="var(--color-text-secondary)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <text className="landing-shot-wire-label" x={route.label.x} y={route.label.y - 7} textAnchor="middle">
                    {label}
                  </text>
                </g>
              );
            })}
          </svg>
          {SHOT_NODES.map((node, index) => {
            const Icon = node.icon;
            const pos = positions[node.id] ?? { x: node.cx, y: node.cy };
            return (
              <Fragment key={node.id}>
                <button
                  type="button"
                  className="landing-shot-node"
                  data-hide={node.hideOnSmall || undefined}
                  data-selected={selected === node.type || undefined}
                  aria-pressed={selected === node.type}
                  aria-label={`Select ${node.name}`}
                  style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                  onClick={() => setSelected(node.type)}
                  onPointerDown={(event) => onNodePointerDown(event, node)}
                  onPointerMove={onNodePointerMove}
                  onPointerUp={onNodePointerEnd}
                  onPointerCancel={onNodePointerEnd}
                  onKeyDown={(event) => onNodeKeyDown(event, node)}
                >
                  <div className="landing-shot-node-head">
                    <span className="landing-shot-node-chip">
                      <Icon size={13} />
                    </span>
                    <span className="landing-shot-node-name">{node.name}</span>
                  </div>
                  {index > 0 && <span className="landing-shot-port" data-side="left" aria-hidden="true" />}
                  {index < SHOT_NODES.length - 1 && (
                    <span className="landing-shot-port" data-side="right" aria-hidden="true" />
                  )}
                  <div className="landing-shot-node-readout">
                    <span>{readout(node.id)}</span>
                    {node.id !== "client" && (
                      <span className="landing-shot-meter" title={`${utilOf(node.id)}% busy`}>
                        <span data-warn={strained(node.id) || undefined} style={{ width: `${utilOf(node.id)}%` }} />
                      </span>
                    )}
                  </div>
                </button>
              </Fragment>
            );
          })}
        </div>
        <div className="landing-shot-side landing-shot-side-right" aria-live="polite">
          <span className="landing-shot-label">Inspector</span>
          {selectedDef ? (
            <>
              <span className="landing-shot-detail-title">{selectedDef.name}</span>
              <span className="landing-shot-detail-meta">{selectedDef.category}</span>
              <p className="landing-shot-detail">{selectedDef.learning.what}</p>
              <p className="landing-shot-detail">{selectedDef.learning.why}</p>
              {Object.entries(selectedDef.defaultConfig)
                .slice(0, 2)
                .map(([key, value]) => (
                  <span key={key} className="landing-shot-config">
                    <span>{key}</span>
                    <strong>{String(value)}</strong>
                  </span>
                ))}
            </>
          ) : (
            <span className="landing-shot-bar landing-shot-bar-wide" />
          )}
        </div>
      </div>
    </div>
  );
}

export default function Landing({ heroPoints, cachedDbLoadPct }: { heroPoints: HeroPoint[]; cachedDbLoadPct: number | null }) {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyMcpLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(MCP_LINK);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = MCP_LINK;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable: nothing to copy with */
      }
      textarea.remove();
    }
    setCopied(true);
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="landing" id="top">
      <a className="landing-skip" href="#main-content">
        Skip to content
      </a>

      <Navbar />

      <main id="main-content">
        <section className="landing-hero" aria-label="Hero">
          <div className="landing-hero-content">
            <h1>
              <MorphText className="landing-hero-title" duration={600}>
                {"Learn system design\nby building it."}
              </MorphText>
            </h1>
            <p className="landing-hero-sub">
              A free system design simulator. Place components on a canvas, wire them, and measure latency, queues, and failures.
            </p>
            <div className="landing-hero-actions">
              <Link href="/workspace" className="ui-button ui-button--primary landing-hero-button">
                Get started
                <Rocket size={16} aria-hidden="true" />
              </Link>
              <button
                type="button"
                className="ui-button ui-button--secondary landing-hero-button"
                aria-label="Copy MCP link"
                title="Copy MCP link"
                onClick={copyMcpLink}
              >
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied ? "Copied" : "MCP"}
              </button>
              <span className="landing-sr-only" role="status">
                {copied ? "MCP link copied" : ""}
              </span>
            </div>
            <div className="landing-shot-wrap" role="region" aria-label="Interactive workspace preview">
              <ProductShot points={heroPoints} />
            </div>
            <p className="landing-sr-only">
              Preview of the Buildsys workspace: component library, architecture canvas, inspector, and
              simulation dock. The load, p95, failure and throughput figures were measured by the Buildsys
              engine for this three-component design at each load level.
            </p>
          </div>
        </section>

        <LibrarySection />
        <McpSection />
        <LearnSection cachedDbLoadPct={cachedDbLoadPct} />
        <FaqSection />
      </main>
      <Footer />
    </div>
  );
}
