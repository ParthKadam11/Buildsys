/**
 * Buildsys patch: orthogonal nudging, run over ALL routes after each wire
 * is routed on its own. Routing alone leaves wires that share a corridor a
 * few px apart (each picks its own corridor centre), which reads as a comb
 * of near-parallel lines crossing each other's corners.
 *
 * For each axis, legs (end legs slide along their card side) that run
 * within TRACK of each other over an overlapping span form a corridor
 * cluster, and every leg in it is spread TRACK apart, keeping their order.
 * Wires sharing a card do not merge: each keeps its own track.
 * A move that would enter a card or fold a corner back is undone.
 *
 * Pure and deterministic: same routes in, same routes out.
 */

import { EDGE_RADIUS, labelOnPoly, roundedPath, type EdgeRoute, type Pt, type Rect } from './edgeRoute';

/** Spacing between unrelated parallel wires, and the reach of a cluster. */
export const TRACK = 16;
/** Shortest leg a corner may be left with, so its fillet still reads. */
const MIN_LEG = 6;
/** How close to a card's corner an end leg may slide its attach point. */
const SIDE_INSET = 20;

export interface NudgeInput {
  id: string;
  from: string;
  to: string;
  route: EdgeRoute;
  /** Header boxes of the two cards: an end leg slides only along its card's side. */
  a: Rect;
  b: Rect;
}

interface Leg {
  wire: number;
  /** Index of the leg's first point; the leg runs points[i] -> points[i + 1]. */
  i: number;
  pos: number;
  lo: number;
  hi: number;
}

function segHits(p1: Pt, p2: Pt, r: Rect): boolean {
  if (Math.abs(p1.y - p2.y) < 0.01) {
    if (p1.y <= r.y || p1.y >= r.y + r.h) return false;
    return Math.max(p1.x, p2.x) > r.x && Math.min(p1.x, p2.x) < r.x + r.w;
  }
  if (p1.x <= r.x || p1.x >= r.x + r.w) return false;
  return Math.max(p1.y, p2.y) > r.y && Math.min(p1.y, p2.y) < r.y + r.h;
}

class Groups {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]!]!;
      i = this.parent[i]!;
    }
    return i;
  }
  join(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** One axis pass. `vertical` moves vertical legs along x; otherwise horizontal legs along y. */
function nudgeAxis(wires: NudgeInput[], pts: Pt[][], cards: Rect[], vertical: boolean): void {
  const legs: Leg[] = [];
  pts.forEach((p, wire) => {
    // End legs move too, sliding their attach point along the card side.
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i]!;
      const b = p[i + 1]!;
      const isVertical = Math.abs(a.x - b.x) < 0.01;
      if (isVertical !== vertical) continue;
      const pos = vertical ? a.x : a.y;
      const s = vertical ? a.y : a.x;
      const e = vertical ? b.y : b.x;
      legs.push({ wire, i, pos, lo: Math.min(s, e), hi: Math.max(s, e) });
    }
  });
  if (legs.length < 2) return;

  const order = legs.map((_, k) => k).sort((p, q) => legs[p]!.pos - legs[q]!.pos || p - q);
  const cluster = new Groups(legs.length);
  for (let x = 0; x < order.length; x++) {
    const a = legs[order[x]!]!;
    for (let y = x + 1; y < order.length; y++) {
      const b = legs[order[y]!]!;
      if (b.pos - a.pos >= TRACK) break;
      if (a.wire !== b.wire && a.lo < b.hi && b.lo < a.hi) cluster.join(order[x]!, order[y]!);
    }
  }

  // Spread apart, n legs need (n - 1) * TRACK: a group also takes in every
  // leg alongside it within that reach, or it would spread into them.
  let members = new Map<number, number[]>();
  for (let grow = 0; grow < 8; grow++) {
    members = new Map();
    for (const k of order) {
      const root = cluster.find(k);
      members.set(root, [...(members.get(root) ?? []), k]);
    }
    let joined = false;
    for (const ks of members.values()) {
      if (ks.length < 2) continue;
      const centre = ks.reduce((s, k) => s + legs[k]!.pos, 0) / ks.length;
      const reach = ((ks.length + 1) / 2) * TRACK;
      for (let j = 0; j < legs.length; j++) {
        if (cluster.find(j) === cluster.find(ks[0]!)) continue;
        const o = legs[j]!;
        if (Math.abs(o.pos - centre) >= reach) continue;
        if (ks.some((k) => legs[k]!.wire !== o.wire && legs[k]!.lo < o.hi && o.lo < legs[k]!.hi)) {
          cluster.join(ks[0]!, j);
          joined = true;
        }
      }
    }
    if (!joined) break;
  }
  /** Where a leg's wire comes from across the leg's axis, so spread legs do not cross. */
  const approach = (k: number): number => {
    const leg = legs[k]!;
    const p = pts[leg.wire]!;
    const q = leg.i > 0 ? p[leg.i - 1] : p[leg.i + 2];
    return q ? (vertical ? q.x : q.y) : leg.pos;
  };

  for (const ks of members.values()) {
    if (ks.length < 2) continue;
    // Every wire keeps its own track, even wires sharing a card: merged
    // into one trunk they could not be told apart.
    const mean = (list: number[]) => list.reduce((s, k) => s + legs[k]!.pos, 0) / list.length;
    const sorted = [...ks].sort(
      (p, q) => Math.round(legs[p]!.pos) - Math.round(legs[q]!.pos) || approach(p) - approach(q) || legs[p]!.wire - legs[q]!.wire,
    );
    const centre = mean(ks);
    const placed: number[] = [];
    // Greedy, in order: each leg takes the nearest valid track to its ideal
    // slot that stays TRACK clear of the legs already placed.
    // Where cards leave no room for a full TRACK, half of it still keeps
    // the wires apart.
    sorted.forEach((k, slot) => {
      const ideal = centre + (slot - (sorted.length - 1) / 2) * TRACK;
      for (const gap of [TRACK, TRACK / 2]) {
        for (const d of OFFSETS) {
          const c = Math.round(ideal + d);
          if (placed.some((p) => Math.abs(p - c) < gap)) continue;
          if (moveBundle([k], c)) {
            placed.push(c);
            return;
          }
        }
      }
    });
  }

  function moveBundle(list: number[], target: number): boolean {
    const saved = list.map((k) => {
      const leg = legs[k]!;
      const p = pts[leg.wire]!;
      return [p[leg.i]!, p[leg.i + 1]!] as const;
    });
    for (const k of list) {
      const leg = legs[k]!;
      const p = pts[leg.wire]!;
      for (const j of [leg.i, leg.i + 1]) p[j] = vertical ? { x: target, y: p[j]!.y } : { x: p[j]!.x, y: target };
    }
    const ok = list.every((k) => {
      const leg = legs[k]!;
      const p = pts[leg.wire]!;
      const orig = saved[list.indexOf(k)]!;
      const w = wires[leg.wire]!;
      const onSide = (r: Rect) =>
        vertical ? target >= r.x + SIDE_INSET && target <= r.x + r.w - SIDE_INSET : target >= r.y + SIDE_INSET && target <= r.y + r.h - SIDE_INSET;
      if (leg.i === 0 && !onSide(w.a)) return false;
      if (leg.i + 2 === p.length && !onSide(w.b)) return false;
      for (const j of [leg.i - 1, leg.i + 1]) {
        if (j < 0 || j + 1 >= p.length) continue;
        // Neighbour legs keep their direction and a corner's worth of length.
        const a = p[j]!;
        const b = p[j + 1]!;
        const oa = j === leg.i - 1 ? p[j]! : orig[1];
        const ob = j === leg.i - 1 ? orig[0] : p[j + 1]!;
        const len = vertical ? b.x - a.x : b.y - a.y;
        const was = vertical ? ob.x - oa.x : ob.y - oa.y;
        if (Math.abs(len) < MIN_LEG || Math.sign(len) !== Math.sign(was)) return false;
      }
      for (let j = Math.max(0, leg.i - 1); j <= leg.i + 1 && j + 1 < p.length; j++) {
        if (cards.some((r) => segHits(p[j]!, p[j + 1]!, r))) return false;
      }
      return true;
    });
    if (ok) {
      for (const k of list) legs[k]!.pos = target;
      return true;
    }
    list.forEach((k, x) => {
      const leg = legs[k]!;
      const p = pts[leg.wire]!;
      p[leg.i] = saved[x]![0];
      p[leg.i + 1] = saved[x]![1];
    });
    return false;
  }
}

/** Candidate shifts from a bundle's ideal track, nearest first. */
const OFFSETS = [0, ...Array.from({ length: 12 }, (_, n) => [(n + 1) * 4, -(n + 1) * 4]).flat()];

/**
 * Nudge every route against the others. `cards` are all card hitboxes
 * (open drawers included). Routes whose points did not move come back as
 * the same objects, so memoised consumers do not churn.
 */
export function nudgeRoutes(wires: NudgeInput[], cards: Rect[]): Map<string, EdgeRoute> {
  const pts = wires.map((w) => w.route.points.map((p) => ({ ...p })));
  // Moving one axis can crowd the other: repeat until settled (bounded).
  for (let pass = 0; pass < 5; pass++) {
    const before = JSON.stringify(pts);
    nudgeAxis(wires, pts, cards, true);
    nudgeAxis(wires, pts, cards, false);
    if (JSON.stringify(pts) === before) break;
  }
  const out = new Map<string, EdgeRoute>();
  wires.forEach((w, k) => {
    const p = pts[k]!;
    const moved = p.some((q, j) => q.x !== w.route.points[j]!.x || q.y !== w.route.points[j]!.y);
    if (!moved) {
      out.set(w.id, w.route);
      return;
    }
    const last = p[p.length - 1]!;
    const { tip, dir } = w.route;
    out.set(w.id, {
      ...w.route,
      points: p,
      d: roundedPath(p, EDGE_RADIUS),
      label: labelOnPoly(p),
      tip: dir === 'left' || dir === 'right' ? { x: tip.x, y: last.y } : { x: last.x, y: tip.y },
    });
  });
  return out;
}
