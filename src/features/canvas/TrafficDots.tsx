"use client";

/**
 * Traffic dots: requests drawn moving along the wires.
 *
 * Architecture adapted from the vendored engine's TrafficDots/dotFlow
 * (MIT, https://github.com/workersio/sim - see docs/SIMULATION.md).
 * The reliability-relevant ideas are theirs: a bounded typed-array dot pool
 * (never one DOM node per simulated request), spawn rate derived
 * logarithmically from measured per-edge throughput, each dot wearing its
 * measured outcome kind (largest-remainder picking, not random), dots
 * riding the exact drawn edge path at one fixed screen speed, and drawing
 * as a handful of concatenated path strings written per animation frame.
 * React renders this only at the snapshot rate; the rAF loop writes `d`
 * attributes directly.
 */

import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useViewport } from "@xyflow/react";
import type { WorkspaceDocument } from "../../lib/domain";
import type { EdgeDotStats } from "../../lib/sim/engine";

export interface EdgeDotStatsFrame {
  at: number;
  map: Map<string, EdgeDotStats>;
}

const MAX_DOTS = 900;
const R_PX = 3;
const R_PENDING_PX = 2.2;
const RING_PX = 4.2;
const BOUNCE_PX = 14;
const LOST_FADE_PX = 30;
const FAIL_HOLD_S = 0.35;
const PAUSE_AFTER_MS = 400;
const DOT_SPEED_PX = 110;
const DOTS_PER_DOUBLING = 1.25;
const DOT_MIN_ZOOM = 0.18;

const D_FAIL = 1;
const D_REFUSED = 2;
const D_LOST = 3;
const D_PENDING = 4;
const DOT_KINDS = 5;
const COLOURS = ["ok", "fail", "refused", "lost", "pending"] as const;

interface Track {
  xy: Float32Array;
  cum: Float32Array;
  length: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Lane {
  id: string;
  track: Track;
  mid: { x: number; y: number };
  emit: number;
  acc: number;
  mix: Float64Array;
  mixAcc: Float64Array;
  retryShare: number;
  retryAcc: number;
  visible: boolean;
}

interface LoopState {
  lanes: Lane[];
  s: Float32Array;
  hold: Float32Array;
  kind: Uint8Array;
  ring: Uint8Array;
  lane: Uint16Array;
  count: number;
  dirty: boolean;
  lastStatsAt: number;
}

function makeLoop(): LoopState {
  return {
    lanes: [],
    s: new Float32Array(MAX_DOTS),
    hold: new Float32Array(MAX_DOTS),
    kind: new Uint8Array(MAX_DOTS),
    ring: new Uint8Array(MAX_DOTS),
    lane: new Uint16Array(MAX_DOTS),
    count: 0,
    dirty: true,
    lastStatsAt: 0,
  };
}

function dotRate(sent: number): number {
  return sent > 0 ? DOTS_PER_DOUBLING * Math.log2(1 + sent) : 0;
}

function pickOutcome(acc: Float64Array, mix: Float64Array): number {
  let best = 0;
  let bestV = -Infinity;
  for (let k = 0; k < DOT_KINDS; k++) {
    const v = acc[k] + mix[k];
    acc[k] = v;
    if (v > bestV) {
      bestV = v;
      best = k;
    }
  }
  acc[best] -= 1;
  return best;
}

function spawn(L: LoopState, li: number, s: number): boolean {
  if (L.count >= MAX_DOTS) return false;
  const lane = L.lanes[li];
  const kind = pickOutcome(lane.mixAcc, lane.mix);
  lane.retryAcc += lane.retryShare;
  let ring = 0;
  if (lane.retryAcc >= 1) {
    lane.retryAcc -= 1;
    ring = 1;
  }
  const i = L.count++;
  L.s[i] = s;
  L.hold[i] = 0;
  L.kind[i] = kind;
  L.ring[i] = ring;
  L.lane[i] = li;
  return true;
}

function seed(L: LoopState, li: number, k: number) {
  const lane = L.lanes[li];
  if (lane.emit <= 0) return;
  const gap = DOT_SPEED_PX / k / lane.emit;
  for (let s = lane.acc * gap; s < lane.track.length; s += gap) {
    if (!spawn(L, li, s)) return;
  }
}

function buildTrack(points: { x: number; y: number }[]): Track {
  const n = points.length;
  const xy = new Float32Array(n * 2);
  const cum = new Float32Array(Math.max(1, n));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    xy[i * 2] = points[i].x;
    xy[i * 2 + 1] = points[i].y;
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    minX = Math.min(minX, points[i].x);
    maxX = Math.max(maxX, points[i].x);
    minY = Math.min(minY, points[i].y);
    maxY = Math.max(maxY, points[i].y);
  }
  return { xy, cum, length: n > 0 ? cum[n - 1] : 0, minX, minY, maxX, maxY };
}

function pointAt(t: Track, s: number, out: { x: number; y: number }) {
  const { xy, cum } = t;
  const n = cum.length;
  if (n < 2 || s <= 0) {
    out.x = xy[0] ?? 0;
    out.y = xy[1] ?? 0;
    return;
  }
  for (let i = 1; i < n; i++) {
    if (cum[i] >= s) {
      const seg = cum[i] - cum[i - 1];
      const f = seg > 0 ? (s - cum[i - 1]) / seg : 0;
      out.x = xy[i * 2 - 2] + (xy[i * 2] - xy[i * 2 - 2]) * f;
      out.y = xy[i * 2 - 1] + (xy[i * 2 + 1] - xy[i * 2 - 1]) * f;
      return;
    }
  }
  out.x = xy[n * 2 - 2];
  out.y = xy[n * 2 - 1];
}

const q = (n: number): number => Math.round(n * 10) / 10;

function circlePath(x: number, y: number, r: number): string {
  const d = q(r * 2);
  const rs = q(r);
  return `M${q(x - r)},${q(y)}a${rs},${rs} 0 1,0 ${d},0a${rs},${rs} 0 1,0 ${-d},0`;
}

function rectPath(x: number, y: number, w: number, h: number): string {
  return `M${q(x)},${q(y)}h${q(w)}v${h}h${q(-w)}z`;
}

interface WiresInput {
  document: WorkspaceDocument;
}

function sampleBezier(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number }[] {
  // Same control-offset family XYFlow's getBezierPath uses for left/right
  // handles; sampled directly (no DOM geometry - detached SVG paths report
  // length 0, which silently emptied every track).
  const off = Math.max(24, Math.abs(b.x - a.x) * 0.3);
  const c1 = { x: a.x + off, y: a.y };
  const c2 = { x: b.x - off, y: b.y };
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const mt = 1 - t;
    pts.push({
      x: mt ** 3 * a.x + 3 * mt ** 2 * t * c1.x + 3 * mt * t ** 2 * c2.x + t ** 3 * b.x,
      y: mt ** 3 * a.y + 3 * mt ** 2 * t * c1.y + 3 * mt * t ** 2 * c2.y + t ** 3 * b.y,
    });
  }
  return pts;
}

function useWires({ document }: WiresInput): Lane[] {
  return useMemo(() => {
    const byId = new Map(document.nodes.map((n) => [n.id, n]));
    const lanes: Lane[] = [];
    for (const edge of document.edges) {
      const aNode = byId.get(edge.source);
      const bNode = byId.get(edge.target);
      if (!aNode || !bNode) continue;
      const pts = sampleBezier(
        { x: aNode.position.x + 200, y: aNode.position.y + 44 },
        { x: bNode.position.x, y: bNode.position.y + 44 },
      );
      const track = buildTrack(pts);
      lanes.push({
        id: edge.id,
        track,
        mid: pts[Math.floor(pts.length / 2)] ?? { x: 0, y: 0 },
        emit: 0,
        acc: 0.5,
        mix: new Float64Array(DOT_KINDS),
        mixAcc: new Float64Array(DOT_KINDS),
        retryShare: 0,
        retryAcc: 0.5,
        visible: false,
      });
    }
    return lanes;
  }, [document.nodes, document.edges]);
}

export const TrafficDots = memo(function TrafficDots({
  document: doc,
  statsRef,
  clock,
}: {
  document: WorkspaceDocument;
  statsRef?: RefObject<EdgeDotStatsFrame>;
  /** Simulated time of the latest snapshot; a change means fresh rates. */
  clock: number;
}) {
  const view = useViewport();
  const svgRef = useRef<SVGSVGElement>(null);
  const pathsRef = useRef<(SVGPathElement | null)[]>([]);
  const stillPathsRef = useRef<(SVGPathElement | null)[]>([]);
  const loopRef = useRef<LoopState | null>(null);
  const viewRef = useRef(view);
  const reducedMotion = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  )[0];
  const wires = useWires({ document: doc });
  const zoom = view.zoom;
  const showDots = zoom >= DOT_MIN_ZOOM;

  useEffect(() => { viewRef.current = view; }, [view]);

  // Keep lanes/dots across wire changes (edits, drags): remap by edge id.
  useEffect(() => {
    const loop = (loopRef.current ??= makeLoop());
    const oldById = new Map(loop.lanes.map((l, i) => [l.id, i]));
    const remap = new Map<number, number>();
    loop.lanes = wires.map((w, i) => {
      const prev = oldById.has(w.id) ? loop.lanes[oldById.get(w.id)!] : undefined;
      if (prev) remap.set(oldById.get(w.id)!, i);
      return {
        ...w,
        emit: prev?.emit ?? 0,
        acc: prev?.acc ?? 0.5,
        mix: prev?.mix ?? w.mix,
        mixAcc: prev?.mixAcc ?? w.mixAcc,
        retryShare: prev?.retryShare ?? 0,
        retryAcc: prev?.retryAcc ?? 0.5,
        visible: prev?.visible ?? false,
      };
    });
    let n = 0;
    for (let i = 0; i < loop.count; i++) {
      const ni = remap.get(loop.lane[i]);
      if (ni === undefined) continue;
      loop.s[n] = loop.s[i];
      loop.hold[n] = loop.hold[i];
      loop.kind[n] = loop.kind[i];
      loop.ring[n] = loop.ring[i];
      loop.lane[n] = ni;
      n++;
    }
    loop.count = n;
    loop.dirty = true;
  }, [wires]);

  // Fresh measured rates at snapshot rate; the only engine read.
  useEffect(() => {
    const loop = (loopRef.current ??= makeLoop());
    const frame = statsRef?.current;
    if (!frame) return;
    loop.lastStatsAt = frame.at;
    for (const lane of loop.lanes) {
      const stats = frame.map.get(lane.id);
      if (!stats) {
        lane.emit = 0;
        continue;
      }
      lane.mix.set(stats.mix);
      lane.retryShare = stats.retryShare;
      const wasIdle = lane.emit <= 0;
      lane.emit = dotRate(stats.sentRate);
      if (!reducedMotion && wasIdle && lane.emit > 0 && lane.visible) {
        seed(loop, loop.lanes.indexOf(lane), viewRef.current.zoom);
      }
    }
    loop.dirty = true;
  }, [clock, statsRef, reducedMotion]);

  // Frame loop: advance dots and write path data. No React state.
  useEffect(() => {
    if (reducedMotion || !showDots) return;
    pathsRef.current = svgRef.current ? [...svgRef.current.querySelectorAll("path")] : [];
    const loop = (loopRef.current ??= makeLoop());
    let raf = 0;
    let last = performance.now();
    const pt = { x: 0, y: 0 };
    const fills: string[] = ["", "", "", "", ""];
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const v = viewRef.current;
      const k = v.zoom;
      const statsAt = statsRef?.current?.at ?? 0;
      const paused = statsAt > 0 && now - statsAt > PAUSE_AFTER_MS;
      const svg = svgRef.current;
      const W = svg?.clientWidth ?? 0;
      const H = svg?.clientHeight ?? 0;

      if (!paused) {
        // Spawn per lane.
        for (let li = 0; li < loop.lanes.length; li++) {
          const lane = loop.lanes[li];
          const t = lane.track;
          let visible = true;
          if (W > 0 && H > 0) {
            const m = 24 / k;
            visible = t.maxX >= -v.x / k - m && t.minX <= (W - v.x) / k + m && t.maxY >= -v.y / k - m && t.minY <= (H - v.y) / k + m;
          }
          if (visible && !lane.visible) seed(loop, li, k);
          lane.visible = visible;
          if (!visible || lane.emit <= 0) continue;
          lane.acc += lane.emit * dt;
          while (lane.acc >= 1) {
            lane.acc -= 1;
            if (!spawn(loop, li, (lane.acc / lane.emit) * (DOT_SPEED_PX / k))) break;
          }
        }
        // Advance dots (world px along their lane).
        const speed = DOT_SPEED_PX / k;
        let i = 0;
        while (i < loop.count) {
          const lane = loop.lanes[loop.lane[i]];
          const len = lane.track.length;
          const kind = loop.kind[i];
          let s = loop.s[i] + speed * dt;
          let dead = false;
          if (kind === D_FAIL) {
            if (s >= len) {
              s = len;
              loop.hold[i] += dt;
              dead = loop.hold[i] > FAIL_HOLD_S;
            }
          } else if (kind === D_REFUSED) {
            dead = s >= len + BOUNCE_PX / k;
          } else if (kind === D_LOST) {
            dead = s >= len * 0.5 + LOST_FADE_PX / k;
          } else {
            dead = s >= len;
          }
          if (dead) {
            const lastIdx = --loop.count;
            loop.s[i] = loop.s[lastIdx];
            loop.hold[i] = loop.hold[lastIdx];
            loop.kind[i] = loop.kind[lastIdx];
            loop.ring[i] = loop.ring[lastIdx];
            loop.lane[i] = loop.lane[lastIdx];
            continue;
          }
          loop.s[i] = s;
          i++;
        }
      }

      // Draw: one path per colour, screen-space circles.
      for (let c = 0; c < DOT_KINDS; c++) fills[c] = "";
      let rings = "";
      for (let i = 0; i < loop.count; i++) {
        const lane = loop.lanes[loop.lane[i]];
        if (!lane.visible) continue;
        const len = lane.track.length;
        const kind = loop.kind[i];
        let s = loop.s[i];
        let scale = 1;
        if (kind === D_REFUSED && s > len) {
          scale = Math.max(0.15, 1 - (s - len) / (BOUNCE_PX / k));
          s = 2 * len - s;
        } else if (kind === D_LOST) {
          const where = len * 0.5;
          if (s > where) scale = Math.max(0.15, 1 - (s - where) / (LOST_FADE_PX / k));
        }
        pointAt(lane.track, s, pt);
        const sx = pt.x * k + v.x;
        const sy = pt.y * k + v.y;
        const r = (kind === D_PENDING ? R_PENDING_PX : R_PX) * scale;
        fills[kind] += circlePath(sx, sy, r);
        if (loop.ring[i] === 1) rings += circlePath(sx, sy, RING_PX * scale);
      }
      for (let c = 0; c < DOT_KINDS; c++) pathsRef.current[c]?.setAttribute("d", fills[c]);
      pathsRef.current[DOT_KINDS]?.setAttribute("d", rings);
      loop.dirty = false;
    };
    raf = requestAnimationFrame(frame);
    const capturedPaths = pathsRef.current;
    return () => {
      cancelAnimationFrame(raf);
      loop.count = 0;
      for (const l of loop.lanes) l.visible = false;
      for (const p of capturedPaths) p?.setAttribute("d", "");
    };
  }, [reducedMotion, showDots, statsRef]);

  // Still bars (reduced motion): redrawn whenever stats change.
  useEffect(() => {
    if (!reducedMotion || !showDots) return;
    stillPathsRef.current = svgRef.current ? [...svgRef.current.querySelectorAll("path")] : [];
    const loop = (loopRef.current ??= makeLoop());
    const v = viewRef.current;
    let back = "";
    const fills: string[] = ["", "", "", "", ""];
    for (const lane of loop.lanes) {
      const frame = statsRef?.current;
      const stats = frame?.map.get(lane.id);
      if (!stats || stats.sentRate <= 0) continue;
      const total = stats.mix.reduce((a, b) => a + b, 0);
      if (total <= 0) continue;
      const sx = lane.mid.x * v.zoom + v.x;
      const sy = lane.mid.y * v.zoom + v.y;
      back += rectPath(sx - 15, sy + 5, 30, 6);
      let x = sx - 14;
      for (let c = 0; c < DOT_KINDS; c++) {
        const w = (stats.mix[c] / total) * 28;
        if (w <= 0.25) continue;
        fills[c] += rectPath(x, sy + 6, w, 4);
        x += w;
      }
    }
    stillPathsRef.current[0]?.setAttribute("d", back);
    for (let c = 0; c < DOT_KINDS; c++) stillPathsRef.current[c + 1]?.setAttribute("d", fills[c]);
  }, [clock, reducedMotion, showDots, statsRef]);

  if (!showDots) return null;

  if (reducedMotion) {
    return (
      <svg ref={svgRef} className="live-token-layer" aria-hidden="true">
        <path className="ftr-bar-back" />
        {COLOURS.map((c) => (
          <path key={c} className={`ftr-bar is-${c}`} />
        ))}
      </svg>
    );
  }

  return (
    <svg ref={svgRef} className="live-token-layer" aria-hidden="true">
      {COLOURS.map((c) => (
        <path key={c} className={`ftr-dot is-${c}`} />
      ))}
      <path className="ftr-dot-ring" />
    </svg>
  );
});
