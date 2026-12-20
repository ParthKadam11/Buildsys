/**
 * Edge routing as pure geometry: node rectangles in, orthogonal path out.
 *
 * This module owns the THREE coupled decisions an edge needs, because a
 * previous attempt proved they cannot be changed independently:
 *
 *   1. ANCHORS. Which side of each box the wire leaves and enters. The old
 *      router pinned these to the visible ports (out right, in left), which
 *      is correct only while the target sits to the right; a target behind
 *      or above the source forced the path to double back across the node
 *      it had just left.
 *   2. PATH. The filleted orthogonal run between those anchors.
 *   3. ARROWHEAD. The arrival direction, which the head must point along.
 *
 * routeEdge returns all three together so a caller cannot mix an anchor
 * choice with a mismatched head.
 *
 * The VISIBLE ports stay where they are (out on the right edge, in on the
 * left): they are the affordance for drawing an edge and they teach the
 * request direction. Only the drawn path picks its sides.
 *
 * No imports on purpose: the module must stay loadable by node-environment
 * unit tests without dragging React or the canvas in.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** Travel direction of the path's FINAL segment, i.e. where the arrow points. */
export type EdgeDir = 'right' | 'left' | 'down' | 'up';

export interface EdgeRoute {
  /** Path for the wire itself. Stops ARROW_INSET short of the tip so the
   *  stroke never pokes through the solid arrowhead. */
  d: string;
  /** Apex of the arrowhead, TIP_BACKOFF outside the target's entry edge. */
  tip: Pt;
  /** Direction the final segment travels; the arrowhead points this way. */
  dir: EdgeDir;
  /**
   * Anchor for the rate label, break mark and delete button. Chosen to sit
   * on the wire's mid leg, which lives strictly in the clear corridor
   * BETWEEN the two boxes, so it is never painted under (and made
   * unclickable by) either endpoint node.
   */
  label: Pt;
  /**
   * The pre-fillet polyline the path is built from, exposed for tests: the
   * filleted path is contained in this polyline's corridor (each fillet cuts
   * inside its corner), so asserting the polyline avoids a box proves the
   * rendered path does too.
   */
  points: Pt[];
}

export const EDGE_STUB = 22;
export const EDGE_RADIUS = 12;

/** How far the wire stops short of the tip so the stroke hides under the head. */
export const ARROW_INSET = 8;
export const ARROW_LEN = 9;
export const ARROW_HALF = 4;

/** Gap between the arrow tip and the target's entry edge. */
const TIP_BACKOFF = 2;

/**
 * Minimum CLEAR corridor between the two boxes for an axis to be routable:
 * the tip backoff (2) plus the arrow inset (8) plus a 2px sliver of visible
 * wire. Below this a side arrival cannot be drawn without the head or the
 * line poking into a box, so the router falls through to the other axis.
 */
const AXIS_MIN_GAP = TIP_BACKOFF + ARROW_INSET + 2;

/** Extra leg length an elbow needs before a wire that was not one becomes one. */
const DIR_HOLD = 32;

/**
 * Perpendicular shift, in world px, for each lane of a bidirectional pair.
 * Two opposite edges get lanes -1 and +1, so their wires (and arrowheads)
 * sit 2 * LANE_OFFSET apart instead of fusing into one line.
 */
export const LANE_OFFSET = 8;

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * Emit an axis-aligned polyline with a fillet at every right-angle corner.
 *
 * Corner radius is clamped to half of BOTH adjacent legs, so two corners
 * sharing a leg can never overlap and kink. The sweep flag comes from the
 * cross product of the incoming and outgoing directions, which is what lets
 * one builder serve every orientation instead of hand-derived flag tables.
 */
export function roundedPath(pts: Pt[], radius: number): string {
  // Drop zero-length legs so a clamped mid never yields a degenerate corner.
  const p: Pt[] = [];
  for (const q of pts) {
    const last = p[p.length - 1];
    if (!last || Math.abs(last.x - q.x) > 0.01 || Math.abs(last.y - q.y) > 0.01) {
      p.push(q);
    }
  }
  if (p.length === 0) return '';
  let d = `M${fmt(p[0]!.x)},${fmt(p[0]!.y)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1]!;
    const c = p[i]!;
    const b = p[i + 1]!;
    const v1 = { x: c.x - a.x, y: c.y - a.y };
    const v2 = { x: b.x - c.x, y: b.y - c.y };
    const l1 = Math.hypot(v1.x, v1.y);
    const l2 = Math.hypot(v2.x, v2.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    // Parallel (or anti-parallel) legs make no corner; tiny legs make no
    // room for an arc worth drawing. Both fall back to a hard vertex.
    const v1Horiz = Math.abs(v1.y) < 0.01;
    const v2Horiz = Math.abs(v2.y) < 0.01;
    if (r < 0.5 || v1Horiz === v2Horiz) {
      d += ` L${fmt(c.x)},${fmt(c.y)}`;
      continue;
    }
    const u1 = { x: v1.x / l1, y: v1.y / l1 };
    const u2 = { x: v2.x / l2, y: v2.y / l2 };
    const sweep = u1.x * u2.y - u1.y * u2.x > 0 ? 1 : 0;
    d +=
      ` L${fmt(c.x - u1.x * r)},${fmt(c.y - u1.y * r)}` +
      ` A${fmt(r)},${fmt(r)} 0 0 ${sweep} ${fmt(c.x + u2.x * r)},${fmt(c.y + u2.y * r)}`;
  }
  const last = p[p.length - 1]!;
  if (p.length > 1) d += ` L${fmt(last.x)},${fmt(last.y)}`;
  return d;
}

/**
 * Pick the exit/entry sides from where the target box actually sits.
 *
 * The rule, chosen deliberately:
 *
 *   - When BOTH axes have a clear corridor, the target's sector decides,
 *     as in Excalidraw's elbow arrows: the axis along which the centres
 *     are further apart relative to the cards' size, leaning horizontal
 *     (H_LEAN) because requests read left-to-right here. A steep diagonal
 *     goes vertical instead of leaving sideways for a long vertical leg.
 *   - Only one axis with a corridor: that axis.
 *   - When NO axis has a clear corridor the boxes themselves overlap.
 *     Nothing can avoid crossing them, so route along the dominant centre
 *     delta and keep the shape sane and finite.
 */
function pickDir(a: Rect, b: Rect, prev?: EdgeDir): EdgeDir {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const hDir: EdgeDir | null =
    b.x - (a.x + a.w) >= AXIS_MIN_GAP ? 'right' : a.x - (b.x + b.w) >= AXIS_MIN_GAP ? 'left' : null;
  const vDir: EdgeDir | null =
    b.y - (a.y + a.h) >= AXIS_MIN_GAP ? 'down' : a.y - (b.y + b.h) >= AXIS_MIN_GAP ? 'up' : null;
  if (hDir && vDir) {
    // Buildsys patch: Excalidraw-style sides. The axis is the sector the
    // other card falls in, measured against the cards' own proportions
    // (a tall stack goes vertical even when a sliver of side gap exists),
    // with a horizontal lean for left-to-right reading and hysteresis so
    // a dragged card does not flip the wire on every pixel.
    const h = Math.abs(dx) / (a.w + b.w);
    const v = Math.abs(dy) / (a.h + b.h);
    const wasV = prev === 'down' || prev === 'up';
    const wasH = prev === 'right' || prev === 'left';
    const lean = H_LEAN * (wasV ? 1 / AXIS_HOLD : wasH ? AXIS_HOLD : 1);
    if (v > h * lean) return vDir;
    // A side gap too narrow for two readable stubs makes a tall Z of slivers;
    // leave from the top or bottom when that gap is the wider one.
    const hGap = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
    const vGap = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    const narrow = 2 * ELBOW_MIN + (wasV ? DIR_HOLD : 0);
    return hGap < narrow && vGap > hGap ? vDir : hDir;
  }
  if (hDir) return hDir;
  if (vDir) return vDir;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'down' : 'up';
}

/**
 * Assumption, not measured: how much further a card must sit vertically
 * than horizontally (relative to the cards' size) before the wire goes
 * vertical. Above 1 because requests read left to right in this tool.
 */
const H_LEAN = 1.25;
/** Hysteresis factor on H_LEAN while a wire already runs on one axis. */
const AXIS_HOLD = 1.15;

/* ------------------------------------------------------------------
 * Buildsys patch: cards are hitboxes. A wire never touches or passes
 * behind any card, its own endpoints included: it leaves and arrives
 * through a straight stub, and the run between the stubs is an
 * orthogonal A* search on the grid of card borders (plus clearance).
 * ------------------------------------------------------------------ */

/** Clearance kept between a wire and every card it does not enter. */
export const CARD_CLEARANCE = 14;
/** Straight run out of the source and into the target before any turn. */
const STUB_OUT = CARD_CLEARANCE + 10;
/** Extra cost per turn: a detour takes up to this many px more run to save one bend. */
const TURN_COST = 120;

/** Optional full hitboxes for the two endpoint cards (e.g. with an open drawer). */
export interface EndpointHitboxes {
  a?: Rect;
  b?: Rect;
  /** The side this wire arrived from last time, so a drag does not flicker it. */
  prev?: EdgeDir;
  /** Last frame's polyline: a blocked wire keeps its old bend line while that stays clear. */
  prevPoints?: Pt[];
}

function padRect(r: Rect, pad: number): Rect {
  return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
}

function containsPt(r: Rect, p: Pt): boolean {
  return p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
}

/** True when an axis-aligned segment enters the rect's interior. */
function segHitsRect(p1: Pt, p2: Pt, r: Rect): boolean {
  if (Math.abs(p1.y - p2.y) < 0.01) {
    const y = p1.y;
    if (y <= r.y || y >= r.y + r.h) return false;
    const lo = Math.min(p1.x, p2.x);
    const hi = Math.max(p1.x, p2.x);
    return hi > r.x && lo < r.x + r.w;
  }
  const x = p1.x;
  if (x <= r.x || x >= r.x + r.w) return false;
  const lo = Math.min(p1.y, p2.y);
  const hi = Math.max(p1.y, p2.y);
  return hi > r.y && lo < r.y + r.h;
}

function polyClear(pts: Pt[], obs: Rect[]): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    for (const r of obs) {
      if (segHitsRect(pts[i]!, pts[i + 1]!, r)) return false;
    }
  }
  return true;
}

/**
 * Clearances tried in order when the cards are packed too tight for the
 * full one: a 28px gap between two cards closes at 14 but stays open at 8.
 */
const CLEARANCE_STEPS = [CARD_CLEARANCE, 8, 4, 1];

/**
 * Pad each card by `pad`, but never so much that a fixed point of the route
 * (a stub end or anchor) is swallowed: fall back to the bare card, and drop
 * a card only when the point is physically under it (cards dragged on top
 * of one another), where no route can avoid it.
 */
function hitboxesAround(cards: Rect[], fixed: Pt[], pad = CARD_CLEARANCE): Rect[] {
  const out: Rect[] = [];
  for (const c of cards) {
    const fit = [pad, ...CLEARANCE_STEPS.filter((s) => s < pad), 0]
      .map((p) => padRect(c, p))
      .find((r) => !fixed.some((p) => containsPt(r, p)));
    if (fit) out.push(fit);
  }
  return out;
}

/**
 * Straight stub from `p` along (ux, uy): STUB_OUT long, but never more than
 * halfway to the first card in its way, so the stub end sits mid-gap rather
 * than inside (or against) a neighbour.
 */
function stubEnd(p: Pt, ux: number, uy: number, cards: Rect[]): Pt {
  let free = Infinity;
  for (const c of cards) {
    if (ux !== 0) {
      if (p.y <= c.y || p.y >= c.y + c.h) continue;
      const d = ux > 0 ? c.x - p.x : p.x - (c.x + c.w);
      if (d >= 0) free = Math.min(free, d);
    } else {
      if (p.x <= c.x || p.x >= c.x + c.w) continue;
      const d = uy > 0 ? c.y - p.y : p.y - (c.y + c.h);
      if (d >= 0) free = Math.min(free, d);
    }
  }
  const len = Math.max(1, Math.min(STUB_OUT, free / 2));
  return { x: p.x + ux * len, y: p.y + uy * len };
}

/** Remove zero-length legs and merge collinear runs. */
function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      const sameX = Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01;
      const sameY = Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01;
      if (sameX || sameY) {
        out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

/** Label on the middle of the longest interior leg (never an endpoint stub). */
export function labelOnPoly(pts: Pt[]): Pt {
  if (pts.length <= 2) {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  let best = 1;
  let bestLen = -1;
  for (let i = 1; i < pts.length - 2; i++) {
    const len = Math.abs(pts[i + 1]!.x - pts[i]!.x) + Math.abs(pts[i + 1]!.y - pts[i]!.y);
    if (len > bestLen) {
      bestLen = len;
      best = i;
    }
  }
  if (bestLen < 0) best = 0;
  return {
    x: (pts[best]!.x + pts[best + 1]!.x) / 2,
    y: (pts[best]!.y + pts[best + 1]!.y) / 2,
  };
}

/** Minimal binary min-heap of [priority, value] pairs. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.vals.length;
  }
  push(key: number, val: number): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.vals.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= this.keys[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): number {
    const top = this.vals[0]!;
    const lastK = this.keys.pop()!;
    const lastV = this.vals.pop()!;
    if (this.vals.length > 0) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.vals.length && this.keys[l]! < this.keys[m]!) m = l;
        if (r < this.vals.length && this.keys[r]! < this.keys[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(i: number, j: number): void {
    [this.keys[i], this.keys[j]] = [this.keys[j]!, this.keys[i]!];
    [this.vals[i], this.vals[j]] = [this.vals[j]!, this.vals[i]!];
  }
}

/**
 * Orthogonal A* from `s` to `e` on the Hanan grid of the obstacle borders.
 * State = grid point + incoming axis, so a turn is charged TURN_COST and
 * the result has as few bends as the obstacles allow. `startAxis` is the
 * axis the wire is already travelling on at `s`. Null when walled in.
 */
function astarOrthogonal(s: Pt, e: Pt, obs: Rect[], startAxis: 0 | 1): Pt[] | null {
  const xsSet = new Set<number>([s.x, e.x]);
  const ysSet = new Set<number>([s.y, e.y]);
  for (const r of obs) {
    xsSet.add(r.x - 1);
    xsSet.add(r.x + r.w + 1);
    ysSet.add(r.y - 1);
    ysSet.add(r.y + r.h + 1);
  }
  const xs = [...xsSet].sort((p, q) => p - q);
  const ys = [...ysSet].sort((p, q) => p - q);
  const nx = xs.length;
  const ny = ys.length;
  const sx = xs.indexOf(s.x);
  const sy = ys.indexOf(s.y);
  const ex = xs.indexOf(e.x);
  const ey = ys.indexOf(e.y);
  if (sx < 0 || sy < 0 || ex < 0 || ey < 0) return null;
  for (const r of obs) if (containsPt(r, s) || containsPt(r, e)) return null;

  // Two states per grid point: arrived travelling horizontally (0) or vertically (1).
  const cells = nx * ny;
  const g = new Float64Array(cells * 2).fill(Infinity);
  const parent = new Int32Array(cells * 2).fill(-1);
  const done = new Uint8Array(cells * 2);
  const state = (ix: number, iy: number, axis: number) => (iy * nx + ix) * 2 + axis;
  const h = (ix: number, iy: number) => Math.abs(xs[ix]! - e.x) + Math.abs(ys[iy]! - e.y);

  const heap = new MinHeap();
  const s0 = state(sx, sy, startAxis);
  g[s0] = 0;
  heap.push(h(sx, sy), s0);

  // Blocked-step cache: a grid step is tested against the obstacles once.
  const blocked = new Map<number, boolean>();
  const stepBlocked = (ax: number, ay: number, bx: number, by: number): boolean => {
    const key = ax === bx ? (Math.min(ay, by) * nx + ax) * 2 + 1 : (ay * nx + Math.min(ax, bx)) * 2;
    let hit = blocked.get(key);
    if (hit === undefined) {
      const p1 = { x: xs[ax]!, y: ys[ay]! };
      const p2 = { x: xs[bx]!, y: ys[by]! };
      hit = obs.some((r) => segHitsRect(p1, p2, r));
      blocked.set(key, hit);
    }
    return hit;
  };

  let goal = -1;
  while (heap.size > 0) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    const cell = u >> 1;
    const axis = u & 1;
    const ux = cell % nx;
    const uy = (cell - ux) / nx;
    if (ux === ex && uy === ey) {
      goal = u;
      break;
    }
    const moves: Array<[number, number, number]> = [
      [ux + 1, uy, 0],
      [ux - 1, uy, 0],
      [ux, uy + 1, 1],
      [ux, uy - 1, 1],
    ];
    for (const [vx, vy, vAxis] of moves) {
      if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
      const v = state(vx, vy, vAxis);
      if (done[v]) continue;
      if (stepBlocked(ux, uy, vx, vy)) continue;
      const step = Math.abs(xs[vx]! - xs[ux]!) + Math.abs(ys[vy]! - ys[uy]!) + (vAxis !== axis ? TURN_COST : 0);
      const cand = g[u]! + step;
      if (cand < g[v]!) {
        g[v] = cand;
        parent[v] = u;
        heap.push(cand + h(vx, vy), v);
      }
    }
  }
  if (goal < 0) return null;

  const rev: Pt[] = [];
  for (let cur = goal; cur !== -1; cur = parent[cur]!) {
    const cell = cur >> 1;
    const cx = cell % nx;
    rev.push({ x: xs[cx]!, y: ys[(cell - cx) / nx]! });
  }
  rev.reverse();
  return rev;
}


const DIRS: EdgeDir[] = ['right', 'left', 'down', 'up'];

/** Inset from a card's corner that a wire may slide its attach point to. */
const FACE_INSET = 20;

/**
 * Buildsys patch: a bend only when the cards do not face each other. When
 * the two spans along the exit side overlap, both ends attach at one shared
 * coordinate inside the overlap (nearest the centres' midpoint), so the wire
 * is a single straight run instead of a jog between two centres. Null when
 * the spans do not overlap by enough to keep the attach points off corners.
 */
function facing(p1: number, len1: number, p2: number, len2: number): number | null {
  const band = facingBand(p1, len1, p2, len2);
  if (!band) return null;
  const mid = (p1 + len1 / 2 + p2 + len2 / 2) / 2;
  return Math.round(Math.min(band[1], Math.max(band[0], mid)));
}

/** The span both cards share along the exit side, kept FACE_INSET off the corners. */
function facingBand(p1: number, len1: number, p2: number, len2: number): [number, number] | null {
  const lo = Math.max(p1, p2) + FACE_INSET;
  const hi = Math.min(p1 + len1, p2 + len2) - FACE_INSET;
  return lo > hi ? null : [lo, hi];
}

/** Anchors, default polyline and straight-run label for one exit/entry side. */
interface Anchors {
  dir: EdgeDir;
  horizontal: boolean;
  sign: 1 | -1;
  start: Pt;
  tip: Pt;
  end: Pt;
  points: Pt[];
  label: Pt;
  /** Cross-axis span a straight run may use when the cards face each other. */
  band: [number, number] | null;
  /** Cross-axis spans the start and end may slide along on their card sides. */
  sBand: [number, number] | null;
  eBand: [number, number] | null;
}

/**
 * Leave `a` and enter `b` along `dir`. `clamp` (preferred side only) stops a
 * squeezed corridor from sending the wire backwards into the source box;
 * other sides are always detoured, so they keep their true anchors.
 */
function anchorsFor(dir: EdgeDir, a: Rect, b: Rect, A: Rect, B: Rect, off: number, clamp: boolean): Anchors {
  const horizontal = dir === 'right' || dir === 'left';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  let start: Pt;
  let tip: Pt;
  let end: Pt;
  let points: Pt[];
  if (horizontal) {
    const shared = facing(a.y, a.h, b.y, b.h);
    start = { x: dir === 'right' ? a.x + a.w : a.x, y: (shared ?? a.y + a.h / 2) + off };
    tip = { x: dir === 'right' ? b.x - TIP_BACKOFF : b.x + b.w + TIP_BACKOFF, y: (shared ?? b.y + b.h / 2) + off };
    let endX = tip.x - sign * ARROW_INSET;
    if (clamp && sign * (endX - start.x) < 0) endX = start.x;
    end = { x: endX, y: tip.y };
    if (Math.abs(end.y - start.y) < 1) {
      points = [start, end];
    } else {
      // Vertical mid leg at the centre of the corridor: leave horizontally,
      // run vertically, arrive horizontally.
      const mid = (start.x + end.x) / 2;
      points = [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
    }
  } else {
    // Vertical exits leave below (or above) the WHOLE card, drawer included.
    const shared = facing(a.x, a.w, b.x, b.w);
    start = { x: (shared ?? a.x + a.w / 2) + off, y: dir === 'down' ? A.y + A.h : A.y };
    tip = { x: (shared ?? b.x + b.w / 2) + off, y: dir === 'down' ? B.y - TIP_BACKOFF : B.y + B.h + TIP_BACKOFF };
    let endY = tip.y - sign * ARROW_INSET;
    if (clamp && sign * (endY - start.y) < 0) endY = start.y;
    end = { x: tip.x, y: endY };
    if (Math.abs(end.x - start.x) < 1) {
      points = [start, end];
    } else {
      const mid = (start.y + end.y) / 2;
      points = [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
    }
  }
  const label = horizontal ? { x: (start.x + tip.x) / 2, y: start.y } : { x: start.x, y: (start.y + tip.y) / 2 };
  const band = off === 0 ? (horizontal ? facingBand(a.y, a.h, b.y, b.h) : facingBand(a.x, a.w, b.x, b.w)) : null;
  const side = (r: Rect): [number, number] | null =>
    off !== 0 ? null : horizontal ? [r.y + FACE_INSET, r.y + r.h - FACE_INSET] : [r.x + FACE_INSET, r.x + r.w - FACE_INSET];
  return { dir, horizontal, sign, start, tip, end, points, label, band, sBand: side(a), eBand: side(b) };
}

/**
 * Straight stubs out of and into the cards, A* between them around every
 * card (both endpoints included) kept `pad` clear; 0 means the bare cards.
 */
function detour(g: Anchors, cards: Rect[], pad: number): Pt[] | null {
  const ux = g.horizontal ? g.sign : 0;
  const uy = g.horizontal ? 0 : g.sign;
  const s1 = stubEnd(g.start, ux, uy, cards);
  const e1 = stubEnd(g.end, -ux, -uy, cards);
  const obs =
    pad > 0 ? hitboxesAround(cards, [s1, e1], pad) : cards.filter((c) => !containsPt(c, s1) && !containsPt(c, e1));
  const inner = astarOrthogonal(s1, e1, obs, g.horizontal ? 0 : 1);
  return inner ? simplify([g.start, ...inner, g.end]) : null;
}

/** Shortest first or last leg a shape may leave, so its corner still reads. */
const MIN_STUB = 16;

/**
 * Buildsys patch: predictable shapes before any search. In order:
 *   1. straight, when the anchors line up;
 *   2. one Z (two bends), its cross leg at the gap's centre;
 *   3. the same Z with its cross leg where it was last frame, then at the
 *      nearest clear line beside an obstacle;
 *   4. one channel around the obstacles (four bends), nearest the middle.
 * Null when none clears; the caller falls back to A*. `obs` are padded
 * hitboxes, the endpoint cards included.
 */
function simpleShape(g: Anchors, obs: Rect[], prev?: Pt[]): Pt[] | null {
  const H = g.horizontal;
  const u = (p: Pt) => (H ? p.x : p.y);
  const v = (p: Pt) => (H ? p.y : p.x);
  const at = (uu: number, vv: number): Pt => (H ? { x: uu, y: vv } : { x: vv, y: uu });
  const S = g.start;
  const E = g.end;
  const clear = (pts: Pt[]) => polyClear(pts, obs);
  const byNear = (list: number[], to: number) =>
    [...new Set(list.map((n) => Math.round(n)))].sort((p, q) => Math.abs(p - to) - Math.abs(q - to) || p - q);
  const prevCross = (bends: number): number | undefined => {
    if (!prev || prev.length !== bends + 2) return undefined;
    const a = prev[Math.floor(prev.length / 2) - (bends === 2 ? 1 : 0)]!;
    return bends === 2 ? u(a) : v(a);
  };

  if (Math.abs(v(S) - v(E)) < 1 && clear([S, E])) return [S, E];
  if (g.band && g.sign * (u(E) - u(S)) > 0) {
    // Facing cards: a straight run at any shared height beats any bend.
    const [blo, bhi] = g.band;
    const prevV = prev && prev.length === 2 ? v(prev[0]!) : undefined;
    const lines = byNear(
      [v(S), ...(prevV !== undefined ? [prevV] : []), ...obs.flatMap((o) => (H ? [o.y - 1, o.y + o.h + 1] : [o.x - 1, o.x + o.w + 1]))]
        .filter((c) => c >= blo && c <= bhi),
      prevV ?? v(S),
    );
    for (const c of lines) {
      const pts = [at(u(S), c), at(u(E), c)];
      if (clear(pts)) return pts;
    }
  }

  const lo = Math.min(u(S), u(E)) + MIN_STUB;
  const hi = Math.max(u(S), u(E)) - MIN_STUB;
  if (lo <= hi && g.sign * (u(E) - u(S)) > 0) {
    const centre = (u(S) + u(E)) / 2;
    const near = byNear(
      obs.flatMap((o) => (H ? [o.x - 1, o.x + o.w + 1] : [o.y - 1, o.y + o.h + 1])).filter((c) => c >= lo && c <= hi),
      centre,
    );
    const was = prevCross(2);
    const cands = [centre, ...(was !== undefined && was >= lo && was <= hi ? [was] : []), ...near];
    // Ends may slide along their card sides (nearest the middle first) so a
    // card in the way of a centre-to-centre Z does not force a detour.
    const borders = obs.flatMap((o) => (H ? [o.y - 1, o.y + o.h + 1] : [o.x - 1, o.x + o.w + 1]));
    const slides = (p: Pt, band: [number, number] | null) =>
      byNear([v(p), ...(band ? borders.filter((c) => c >= band[0] && c <= band[1]) : [])], v(p)).slice(0, 4);
    const ends = slides(S, g.sBand)
      .flatMap((vs) => slides(E, g.eBand).map((ve) => [vs, ve] as const))
      .sort((p, q) => Math.abs(p[0] - v(S)) + Math.abs(p[1] - v(E)) - (Math.abs(q[0] - v(S)) + Math.abs(q[1] - v(E))));
    for (const [vs, ve] of ends) {
      const s = at(u(S), vs);
      const e = at(u(E), ve);
      for (const c of cands) {
        const pts = Math.abs(vs - ve) < 1 ? [s, e] : [s, at(c, vs), at(c, ve), e];
        if (clear(pts)) return pts;
      }
    }
  }

  const a1 = u(S) + g.sign * STUB_OUT;
  const a2 = u(E) - g.sign * STUB_OUT;
  const mid = (v(S) + v(E)) / 2;
  const was = prevCross(4);
  const channels = [
    ...(was !== undefined ? [was] : []),
    ...byNear(obs.flatMap((o) => (H ? [o.y - 1, o.y + o.h + 1] : [o.x - 1, o.x + o.w + 1])), mid),
  ];
  for (const c of channels) {
    // A channel a hair off either end is a wiggle, not a route.
    const jog = (to: number) => Math.abs(c - to) > 0.5 && Math.abs(c - to) < EDGE_RADIUS * 2;
    if (jog(v(S)) || jog(v(E))) continue;
    const pts = simplify([S, at(a1, v(S)), at(a1, c), at(a2, c), at(a2, v(E)), E]);
    if (clear(pts)) return pts;
  }
  return null;
}

/**
 * Shortest leg an elbow may have, so its corner reads and the arrowhead
 * fits; Excalidraw's elbow arrows keep the same 40px BASE_PADDING.
 */
const ELBOW_MIN = 40;

interface Elbow {
  points: Pt[];
  tip: Pt;
  dir: EdgeDir;
}

/**
 * Buildsys patch: Excalidraw's one-corner route. Cards that sit diagonally
 * (no shared span on either axis) join with a single bend instead of a Z:
 * first leaving the source's top or bottom and arriving on the target's
 * side (the in-port side), else leaving the source's side and arriving on
 * the target's top or bottom. `A`/`B` are the full hitboxes, `a`/`b` the
 * headers that place the side anchors. Null when neither fits or clears.
 */
function elbowShape(a: Rect, b: Rect, A: Rect, B: Rect, cards: Rect[], prev?: Pt[]): Elbow | null {
  const wasElbow = prev?.length === 3;
  const min = ELBOW_MIN + (wasElbow ? 0 : DIR_HOLD / 2);
  const prevHv = wasElbow && Math.abs(prev[0]!.y - prev[1]!.y) < 0.01;
  // Attach points slide along the card sides (as Excalidraw's bindings sit
  // anywhere on a side): the centres first, then last frame's lines, then
  // the nearest lines clear of a neighbour, FACE_INSET off the corners.
  const borders = (axis: 'x' | 'y', lo: number, hi: number, from: number, was?: number): number[] => {
    const lines = cards.flatMap((c) =>
      CLEARANCE_STEPS.filter((p) => p >= 8).flatMap((p) =>
        axis === 'x' ? [c.x - p - 1, c.x + c.w + p + 1] : [c.y - p - 1, c.y + c.h + p + 1],
      ),
    );
    const near = [...new Set(lines.map(Math.round))]
      .filter((c) => c >= lo && c <= hi)
      .sort((p, q) => Math.abs(p - from) - Math.abs(q - from) || p - q)
      .slice(0, 6);
    return [from, ...(was !== undefined && was >= lo && was <= hi ? [was] : []), ...near];
  };
  const pairs = (us: number[], vs: number[], u0: number, v0: number) =>
    us
      .flatMap((u) => vs.map((v) => [u, v] as const))
      .sort((p, q) => Math.abs(p[0] - u0) + Math.abs(p[1] - v0) - (Math.abs(q[0] - u0) + Math.abs(q[1] - v0)));

  const fits = (e: Elbow): boolean => {
    const ends = [e.points[0]!, e.points[2]!];
    if ([...ends, e.tip].some((p) => cards.some((c) => containsPt(c, p)))) return false;
    return CLEARANCE_STEPS.filter((p) => p >= 8).some((pad) => polyClear(e.points, hitboxesAround(cards, ends, pad)));
  };

  const vh = (): Elbow | null => {
    const out = vhAt(a.x + a.w / 2, b.y + b.h / 2);
    if (!out) return null;
    const xs = borders('x', a.x + FACE_INSET, a.x + a.w - FACE_INSET, a.x + a.w / 2, wasElbow && !prevHv ? prev[0]!.x : undefined);
    const ys = borders('y', b.y + FACE_INSET, b.y + b.h - FACE_INSET, b.y + b.h / 2, wasElbow && !prevHv ? prev[2]!.y : undefined);
    for (const [x, y] of pairs(xs, ys, a.x + a.w / 2, b.y + b.h / 2)) {
      const e = vhAt(x, y);
      if (e && fits(e)) return e;
    }
    return null;
  };
  const hv = (): Elbow | null => {
    const out = hvAt(a.y + a.h / 2, b.x + b.w / 2);
    if (!out) return null;
    const ys = borders('y', a.y + FACE_INSET, a.y + a.h - FACE_INSET, a.y + a.h / 2, prevHv ? prev[0]!.y : undefined);
    const xs = borders('x', b.x + FACE_INSET, b.x + b.w - FACE_INSET, b.x + b.w / 2, prevHv ? prev[2]!.x : undefined);
    for (const [y, x] of pairs(ys, xs, a.y + a.h / 2, b.x + b.w / 2)) {
      const e = hvAt(y, x);
      if (e && fits(e)) return e;
    }
    return null;
  };

  /** Leave `a`'s top or bottom at x = acx, arrive on `b`'s side at y = bcy. */
  function vhAt(x: number, y: number): Elbow | null {
    const bcx = b.x + b.w / 2;
    const acx = a.x + a.w / 2;
    const dir: EdgeDir | null = bcx > acx ? 'right' : bcx < acx ? 'left' : null;
    if (!dir) return null;
    const tipX = dir === 'right' ? b.x - TIP_BACKOFF : b.x + b.w + TIP_BACKOFF;
    const endX = dir === 'right' ? tipX - ARROW_INSET : tipX + ARROW_INSET;
    if ((dir === 'right' ? endX - x : x - endX) < min) return null;
    const startY = y > A.y + A.h + min ? A.y + A.h : y < A.y - min ? A.y : null;
    if (startY === null) return null;
    return {
      points: [{ x, y: startY }, { x, y }, { x: endX, y }],
      tip: { x: tipX, y },
      dir,
    };
  }
  /** Leave `a`'s side at y, arrive on `b`'s top or bottom at x. */
  function hvAt(y: number, x: number): Elbow | null {
    const startX = x > a.x + a.w + min ? a.x + a.w : x < a.x - min ? a.x : null;
    if (startX === null) return null;
    const top = B.y - TIP_BACKOFF;
    const bottom = B.y + B.h + TIP_BACKOFF;
    const dir: EdgeDir | null = top - ARROW_INSET - y >= min ? 'down' : y - (bottom + ARROW_INSET) >= min ? 'up' : null;
    if (!dir) return null;
    const tipY = dir === 'down' ? top : bottom;
    const endY = dir === 'down' ? tipY - ARROW_INSET : tipY + ARROW_INSET;
    return {
      points: [{ x: startX, y }, { x, y }, { x, y: endY }],
      tip: { x, y: tipY },
      dir,
    };
  }

  // The variant drawn last frame goes first, so a drag does not swap them.
  for (const make of prevHv ? [hv, vh] : [vh, hv]) {
    const e = make();
    if (e) return e;
  }
  return null;
}

/**
 * Route one edge from box `a` to box `b`.
 *
 * `lane` is 0 for a lone edge; a bidirectional pair passes -1 and +1 so the
 * two wires shift LANE_OFFSET to either side of the shared corridor instead
 * of overlapping into one line.
 *
 * `obstacles` are the OTHER cards' hitboxes; `hit` optionally gives the
 * endpoint cards' full hitboxes (a card with its metrics drawer open is
 * taller than its header box `a`/`b`, which still places the side ports).
 * With obstacles the wire keeps CARD_CLEARANCE from every card, its own
 * included, wherever the cards leave room to.
 */
export function routeEdge(
  a: Rect,
  b: Rect,
  lane = 0,
  obstacles: Rect[] = [],
  hit: EndpointHitboxes = {},
): EdgeRoute {
  const A = hit.a ?? a;
  const B = hit.b ?? b;
  const off = lane * LANE_OFFSET;
  const preferred = pickDir(A, B, hit.prev);
  const plain = anchorsFor(preferred, a, b, A, B, off, true);
  const routed = (g: Anchors, pts: Pt[]): EdgeRoute => {
    const last = pts[pts.length - 1]!;
    // A straight run may have moved within the shared band; the head follows it.
    const tip = g.horizontal ? { x: g.tip.x, y: last.y } : { x: last.x, y: g.tip.y };
    const moved = tip.x !== g.tip.x || tip.y !== g.tip.y;
    return {
      d: roundedPath(pts, EDGE_RADIUS),
      tip,
      dir: g.dir,
      label: pts.length === 2 && !moved ? g.label : labelOnPoly(pts),
      points: pts,
    };
  };

  if (obstacles.length === 0 && !hit.a && !hit.b && plain.points.length === 2) return routed(plain, plain.points);

  // A side is usable only when its anchors sit in the open, not under a
  // neighbouring card (one parked flush against the entry side).
  const usable = (g: Anchors): boolean =>
    ![g.start, g.end, g.tip].some((p) => obstacles.some((o) => containsPt(o, p))) &&
    !containsPt(A, g.end) &&
    !containsPt(B, g.start);

  const cards = [...obstacles, A, B];
  // Fast path: the simple route already clears every card. Like an
  // Excalidraw arrow bound where it was grabbed, a wire keeps to the visible
  // ports: straight, then the port-to-port Z for side-by-side cards; one
  // corner first only for steep pairs, where it still lands on the in-port.
  const plainClear = (): boolean => {
    if (!usable(plain)) return false;
    const others = hitboxesAround(obstacles, [plain.start, plain.end]);
    const mid = plain.points.slice(1, -1);
    const own = [hit.a, hit.b].filter((r): r is Rect => r !== undefined);
    return polyClear(plain.points, others) && polyClear(mid.length >= 2 ? mid : [], own);
  };
  if ((plain.points.length === 2 || plain.horizontal) && plainClear()) return routed(plain, plain.points);
  if (lane === 0 && !plain.band) {
    const e = elbowShape(a, b, A, B, cards, hit.prevPoints);
    if (e) {
      const longest = Math.abs(e.points[1]!.x - e.points[0]!.x) + Math.abs(e.points[1]!.y - e.points[0]!.y) >=
        Math.abs(e.points[2]!.x - e.points[1]!.x) + Math.abs(e.points[2]!.y - e.points[1]!.y) ? 0 : 1;
      const p = e.points[longest]!;
      const q = e.points[longest + 1]!;
      return {
        d: roundedPath(e.points, EDGE_RADIUS),
        tip: e.tip,
        dir: e.dir,
        label: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
        points: e.points,
      };
    }
  }
  if (!plain.horizontal && plain.points.length !== 2 && plainClear()) return routed(plain, plain.points);

  // Detour: the preferred side first, then the sides facing the target.
  const dx = B.x + B.w / 2 - (A.x + A.w / 2);
  const dy = B.y + B.h / 2 - (A.y + A.h / 2);
  const toward = (d: EdgeDir) => (d === 'right' ? dx : d === 'left' ? -dx : d === 'down' ? dy : -dy);
  const sides = [preferred, ...DIRS.filter((d) => d !== preferred).sort((p, q) => toward(q) - toward(p))]
    .map((d) => (d === preferred ? plain : anchorsFor(d, a, b, A, B, off, false)))
    .filter(usable);

  // Widest clearance the layout leaves room for; packed cards step it down.
  // A simple shape on the side the wire faces beats any other side, even at
  // a tighter clearance.
  for (const g of sides) {
    for (const pad of CLEARANCE_STEPS.filter((p) => p >= 8)) {
      const shape = simpleShape(g, hitboxesAround(cards, [g.start, g.end], pad), g === plain ? hit.prevPoints : undefined);
      if (shape) return routed(g, shape);
    }
  }
  for (const pad of [...CLEARANCE_STEPS, 0]) {
    for (const g of sides) {
      const pts = detour(g, cards, pad);
      if (pts) return routed(g, pts);
    }
  }
  // Cards dragged on top of each other: nothing can avoid them.
  return routed(plain, plain.points);
}

/**
 * Buildsys patch: wires route against each card's RESERVED box (open drawer
 * included) so zooming or pressing Play never reroutes them, but the drawer
 * is often drawn shorter (no chips, zoomed out, no run yet), which left a
 * wire leaving or entering the bottom floating below the card. Stretch that
 * end leg to the bottom edge actually drawn; the route's shape is unchanged.
 * Each pair is [reserved bottom y, drawn bottom y] for the source and target.
 */
export function attachToDrawn(r: EdgeRoute, a: [number, number], b: [number, number]): EdgeRoute {
  const pts = r.points.map((p) => ({ ...p }));
  let tip = r.tip;
  let changed = false;
  const first = pts[0]!;
  const second = pts[1];
  if (a[1] < a[0] && Math.abs(first.y - a[0]) < 0.5 && second && Math.abs(second.x - first.x) < 0.01 && second.y > first.y) {
    first.y = a[1];
    changed = true;
  }
  if (r.dir === 'up' && b[1] < b[0] && Math.abs(r.tip.y - (b[0] + TIP_BACKOFF)) < 0.5) {
    tip = { x: r.tip.x, y: b[1] + TIP_BACKOFF };
    pts[pts.length - 1]!.y = tip.y + ARROW_INSET;
    changed = true;
  }
  if (!changed) return r;
  const label = pts.length === 2 ? { x: (pts[0]!.x + tip.x) / 2, y: (pts[0]!.y + tip.y) / 2 } : r.label;
  return { ...r, d: roundedPath(pts, EDGE_RADIUS), tip, label, points: pts };
}

/**
 * Arrowhead for an axis-aligned arrival: four fixed triangles, one per
 * direction, so there is no per-edge trigonometry. `dir` is the travel
 * direction of the final segment, exactly as routeEdge reports it.
 */
export function arrowPath(tip: Pt, dir: EdgeDir): string {
  const x = fmt(tip.x);
  const y = fmt(tip.y);
  switch (dir) {
    case 'right':
      return `M${x},${y} L${fmt(tip.x - ARROW_LEN)},${fmt(tip.y - ARROW_HALF)} L${fmt(
        tip.x - ARROW_LEN,
      )},${fmt(tip.y + ARROW_HALF)} Z`;
    case 'left':
      return `M${x},${y} L${fmt(tip.x + ARROW_LEN)},${fmt(tip.y - ARROW_HALF)} L${fmt(
        tip.x + ARROW_LEN,
      )},${fmt(tip.y + ARROW_HALF)} Z`;
    case 'down':
      return `M${x},${y} L${fmt(tip.x - ARROW_HALF)},${fmt(tip.y - ARROW_LEN)} L${fmt(
        tip.x + ARROW_HALF,
      )},${fmt(tip.y - ARROW_LEN)} Z`;
    case 'up':
      return `M${x},${y} L${fmt(tip.x - ARROW_HALF)},${fmt(tip.y + ARROW_LEN)} L${fmt(
        tip.x + ARROW_HALF,
      )},${fmt(tip.y + ARROW_LEN)} Z`;
  }
}

/**
 * Path for the in-flight link preview: from a source box to a bare point
 * (the pointer, or the armed-click stub). Same side-selection idea with the
 * point treated as a zero-size target, and the wire runs all the way to the
 * point because the preview draws no arrowhead.
 */
export function previewPath(a: Rect, px: number, py: number): string {
  let dir: EdgeDir;
  if (px >= a.x + a.w + AXIS_MIN_GAP) dir = 'right';
  else if (px <= a.x - AXIS_MIN_GAP) dir = 'left';
  else if (py >= a.y + a.h + AXIS_MIN_GAP) dir = 'down';
  else if (py <= a.y - AXIS_MIN_GAP) dir = 'up';
  // Pointer over or beside the source: default to the out-port side.
  else dir = 'right';

  if (dir === 'right' || dir === 'left') {
    const start: Pt = { x: dir === 'right' ? a.x + a.w : a.x, y: a.y + a.h / 2 };
    if (Math.abs(py - start.y) < 1)
      return roundedPath([start, { x: px, y: py }], EDGE_RADIUS);
    const mid = (start.x + px) / 2;
    return roundedPath(
      [start, { x: mid, y: start.y }, { x: mid, y: py }, { x: px, y: py }],
      EDGE_RADIUS,
    );
  }
  const start: Pt = { x: a.x + a.w / 2, y: dir === 'down' ? a.y + a.h : a.y };
  if (Math.abs(px - start.x) < 1)
    return roundedPath([start, { x: px, y: py }], EDGE_RADIUS);
  const mid = (start.y + py) / 2;
  return roundedPath(
    [start, { x: start.x, y: mid }, { x: px, y: mid }, { x: px, y: py }],
    EDGE_RADIUS,
  );
}
