/**
 * Buildsys patch: route morphing as pure geometry.
 *
 * When a wire's route changes SHAPE (it switches side, gains a bend, or
 * jumps to another corridor) the change glides over MORPH_MS instead of
 * teleporting. The two ends never lag: every frame is pinned to the live
 * endpoints, so a wire stays attached 1:1 to a card being dragged while only
 * its body eases into the new path. A plain move (same shape, endpoints
 * following a card) is not a morph and is drawn directly.
 *
 * No imports from React or the canvas, so node-environment tests load it.
 */

import type { EdgeRoute, Pt } from './edgeRoute';

/** `--dur-slow` in tokens.css. */
export const MORPH_MS = 200;

/** Samples per polyline while morphing; enough that corners read as corners. */
const SAMPLES = 64;

/** A mid-route point moving this much further than either end is a corridor jump. */
const JUMP_PX = 24;

/**
 * `--ease-out` in tokens.css, cubic-bezier(0.16, 0.84, 0.44, 1), solved for
 * x with Newton steps and a bisection fallback.
 */
export function easeOut(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = 0.16;
  const y1 = 0.84;
  const x2 = 0.44;
  const y2 = 1;
  const bez = (u: number, p1: number, p2: number) => 3 * (1 - u) * (1 - u) * u * p1 + 3 * (1 - u) * u * u * p2 + u * u * u;
  const dBez = (u: number, p1: number, p2: number) =>
    3 * (1 - u) * (1 - u) * p1 + 6 * (1 - u) * u * (p2 - p1) + 3 * u * u * (1 - p2);
  let u = t;
  for (let i = 0; i < 6; i++) {
    const err = bez(u, x1, x2) - t;
    if (Math.abs(err) < 1e-5) return bez(u, y1, y2);
    const slope = dBez(u, x1, x2);
    if (Math.abs(slope) < 1e-6) break;
    u -= err / slope;
  }
  let lo = 0;
  let hi = 1;
  u = t;
  for (let i = 0; i < 24; i++) {
    const x = bez(u, x1, x2);
    if (Math.abs(x - t) < 1e-5) break;
    if (x < t) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return bez(u, y1, y2);
}

/** `SAMPLES` points evenly spaced by arc length along a polyline. */
export function resample(points: Pt[], n = SAMPLES): Pt[] {
  if (points.length === 0) return [];
  if (points.length === 1) return Array.from({ length: n }, () => ({ ...points[0]! }));
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  }
  const total = cum[cum.length - 1]!;
  const out: Pt[] = [];
  let seg = 1;
  for (let k = 0; k < n; k++) {
    const s = (total * k) / (n - 1);
    while (seg < points.length - 1 && cum[seg]! < s) seg++;
    const a = points[seg - 1]!;
    const b = points[seg]!;
    const len = cum[seg]! - cum[seg - 1]!;
    const f = len > 0 ? (s - cum[seg - 1]!) / len : 0;
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return out;
}

/**
 * The frame `e` (eased progress, 0..1) of a morph from `from` to `to`, both
 * resampled to the same length. The blend is corrected so its first and
 * last points are exactly `to`'s: a wire whose ends moved rigidly with the
 * cards shows no lag at all, and only a change of shape is eased.
 */
export function blend(from: Pt[], to: Pt[], e: number): Pt[] {
  const n = to.length;
  if (from.length !== n || n === 0) return to;
  const k = 1 - e;
  const ds = { x: to[0]!.x - from[0]!.x, y: to[0]!.y - from[0]!.y };
  const de = { x: to[n - 1]!.x - from[n - 1]!.x, y: to[n - 1]!.y - from[n - 1]!.y };
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const f = n > 1 ? i / (n - 1) : 0;
    out.push({
      x: to[i]!.x + k * (from[i]!.x - to[i]!.x + ds.x * (1 - f) + de.x * f),
      y: to[i]!.y + k * (from[i]!.y - to[i]!.y + ds.y * (1 - f) + de.y * f),
    });
  }
  return out;
}

/** Straight-segment path through a resampled polyline. */
export function polylineD(pts: Pt[]): string {
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    d += `${i === 0 ? 'M' : ' L'}${Math.round(pts[i]!.x * 10) / 10},${Math.round(pts[i]!.y * 10) / 10}`;
  }
  return d;
}

/**
 * True when `next` is a different SHAPE of wire than `prev`, rather than the
 * same shape following its endpoints: another arrival side, another number
 * of bends, or a bend that jumped further than either end moved.
 */
export function shapeChanged(prev: EdgeRoute, next: EdgeRoute): boolean {
  if (prev.dir !== next.dir || prev.points.length !== next.points.length) return true;
  const n = next.points.length;
  const endMove = Math.max(
    Math.hypot(next.points[0]!.x - prev.points[0]!.x, next.points[0]!.y - prev.points[0]!.y),
    Math.hypot(next.points[n - 1]!.x - prev.points[n - 1]!.x, next.points[n - 1]!.y - prev.points[n - 1]!.y),
  );
  for (let i = 1; i < n - 1; i++) {
    const move = Math.hypot(next.points[i]!.x - prev.points[i]!.x, next.points[i]!.y - prev.points[i]!.y);
    if (move > endMove + JUMP_PX) return true;
  }
  return false;
}
