import { describe, expect, it } from "vitest";
import { nudgeRoutes, TRACK, type NudgeInput } from "./edgeNudge";
import { routeEdge, type Pt, type Rect } from "./edgeRoute";

const card = (x: number, y: number, w = 216, h = 104): Rect => ({ x, y, w, h });

/** x of every vertical interior leg. */
const verticalXs = (pts: Pt[]) => {
  const xs: number[] = [];
  for (let i = 1; i + 2 < pts.length; i++) if (pts[i]!.x === pts[i + 1]!.x) xs.push(pts[i]!.x);
  return xs;
};

function hits(p1: Pt, p2: Pt, r: Rect): boolean {
  if (Math.abs(p1.y - p2.y) < 0.01) {
    if (p1.y <= r.y || p1.y >= r.y + r.h) return false;
    return Math.max(p1.x, p2.x) > r.x && Math.min(p1.x, p2.x) < r.x + r.w;
  }
  if (p1.x <= r.x || p1.x >= r.x + r.w) return false;
  return Math.max(p1.y, p2.y) > r.y && Math.min(p1.y, p2.y) < r.y + r.h;
}

/** Zero-size boxes: end legs have no side to slide along, so only interior legs move. */
const pinned: Rect = { x: 0, y: 0, w: 0, h: 0 };
const wire = (id: string, from: string, to: string, points: Pt[], a = pinned, b = pinned): NudgeInput => ({
  id,
  from,
  to,
  a,
  b,
  route: { d: "", tip: { x: points.at(-1)!.x + 8, y: points.at(-1)!.y }, dir: "right", label: points[0]!, points },
});

describe("nudgeRoutes", () => {
  it("gives wires into the same card their own tracks instead of merging them", () => {
    const z = (y: number, mid: number): Pt[] => [{ x: 0, y }, { x: mid, y }, { x: mid, y: 500 }, { x: 400, y: 500 }];
    const out = nudgeRoutes([wire("a", "s1", "t", z(0, 200)), wire("b", "s2", "t", z(100, 206)), wire("c", "s3", "t", z(200, 211))], []);
    const xs = ["a", "b", "c"].map((id) => verticalXs(out.get(id)!.points)[0]!).sort((p, q) => p - q);
    expect(xs[1]! - xs[0]!).toBeGreaterThanOrEqual(TRACK);
    expect(xs[2]! - xs[1]!).toBeGreaterThanOrEqual(TRACK);
  });

  it("spreads unrelated wires sharing a corridor TRACK apart, in order", () => {
    const z = (y: number, mid: number, endY: number): Pt[] => [{ x: 0, y }, { x: mid, y }, { x: mid, y: endY }, { x: 400, y: endY }];
    const out = nudgeRoutes([wire("a", "s1", "t1", z(0, 200, 500)), wire("b", "s2", "t2", z(50, 204, 450))], []);
    const xa = verticalXs(out.get("a")!.points)[0]!;
    const xb = verticalXs(out.get("b")!.points)[0]!;
    expect(xb - xa).toBe(TRACK);
  });

  it("leaves well-separated wires untouched", () => {
    const w = wire("a", "s", "t", [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 300 }, { x: 400, y: 300 }]);
    const out = nudgeRoutes([w, wire("b", "s2", "t2", [{ x: 0, y: 40 }, { x: 260, y: 40 }, { x: 260, y: 340 }, { x: 400, y: 340 }])], []);
    expect(out.get("a")).toBe(w.route);
  });

  it("never pushes a wire into a card", () => {
    const z = (y: number, mid: number, endY: number): Pt[] => [{ x: 0, y }, { x: mid, y }, { x: mid, y: endY }, { x: 400, y: endY }];
    const wall = card(150, 100, 52, 300); // right edge at 202: no room to the left of 204
    const out = nudgeRoutes([wire("a", "s1", "t1", z(0, 204, 500)), wire("b", "s2", "t2", z(50, 210, 450))], [wall]);
    for (const id of ["a", "b"]) {
      const p = out.get(id)!.points;
      for (let i = 0; i < p.length - 1; i++) expect(hits(p[i]!, p[i + 1]!, wall)).toBe(false);
    }
  });

  it("keeps routed fan-ins off every card and leaves no near-parallel legs", () => {
    const target = card(900, 600);
    const sources = [card(0, 0), card(0, 300), card(300, 0), card(300, 300)];
    const all = [target, ...sources];
    const wires = sources.map((s, k) =>
      ({ id: `w${k}`, from: `s${k}`, to: "t", a: s, b: target, route: routeEdge(s, target, 0, all.filter((c) => c !== s && c !== target)) }),
    );
    const out = nudgeRoutes(wires, all);
    const xs = [...out.values()].flatMap((r) => verticalXs(r.points));
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
      expect(Math.abs(xs[i]! - xs[j]!)).toBeGreaterThanOrEqual(TRACK);
    }
    for (const [id, r] of out) {
      const k = Number(id.slice(1));
      for (const c of all.filter((c) => c !== sources[k] && c !== target)) {
        for (let i = 0; i < r.points.length - 1; i++) expect(hits(r.points[i]!, r.points[i + 1]!, c)).toBe(false);
      }
    }
  });

  it("keeps every wire apart on either axis in random fan-ins, arrowheads on their wires", () => {
    let tight = 0;
    let seed = 3;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let t = 0; t < 60; t++) {
      const target = card(1000, 300 + rand() * 40);
      const sources: Rect[] = [];
      for (let k = 0; k < 4; k++) sources.push(card(k % 2 ? 380 : 0, Math.floor(k / 2) * 320 + rand() * 120));
      const all = [target, ...sources];
      const wires: NudgeInput[] = sources.map((s, k) => ({
        id: `w${k}`, from: `s${k}`, to: "t", a: s, b: target,
        route: routeEdge(s, target, 0, all.filter((c) => c !== s && c !== target)),
      }));
      const out = nudgeRoutes(wires, all);
      const legs: Array<{ v: boolean; pos: number; lo: number; hi: number; id: string }> = [];
      for (const [id, r] of out) {
        expect(r.dir === "right" || r.dir === "left" ? r.tip.y : r.tip.x).toBe(r.dir === "right" || r.dir === "left" ? r.points.at(-1)!.y : r.points.at(-1)!.x);
        for (let i = 0; i + 1 < r.points.length; i++) {
          const a = r.points[i]!;
          const b = r.points[i + 1]!;
          const v = a.x === b.x;
          legs.push({ v, pos: v ? a.x : a.y, lo: Math.min(v ? a.y : a.x, v ? b.y : b.x), hi: Math.max(v ? a.y : a.x, v ? b.y : b.x), id });
        }
      }
      for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
        const p = legs[i]!;
        const q = legs[j]!;
        if (p.v !== q.v || p.id === q.id || Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo) <= 0) continue;
        const gap = Math.abs(p.pos - q.pos);
        // Never merged; a full TRACK unless cards leave no room, then half.
        expect(gap, `layout ${t}`).toBeGreaterThanOrEqual(TRACK / 2);
        if (gap < TRACK) tight++;
      }
    }
    expect(tight).toBeLessThanOrEqual(1);
  });

  it("never slides an end leg past its card's side", () => {
    const a = card(0, 0);
    const b = card(600, 0);
    const out = nudgeRoutes(
      [
        { id: "x", from: "a", to: "b", a, b, route: routeEdge(a, b) },
        { id: "y", from: "c", to: "d", a: card(0, 200), b: card(600, 200), route: routeEdge(card(0, 52 - 6), card(600, 52 - 6)) },
      ],
      [],
    );
    const y = out.get("x")!.points[0]!.y;
    expect(y).toBeGreaterThanOrEqual(a.y + 20);
    expect(y).toBeLessThanOrEqual(a.y + a.h - 20);
  });

  it("is deterministic", () => {
    const z = (y: number, mid: number): Pt[] => [{ x: 0, y }, { x: mid, y }, { x: mid, y: 500 }, { x: 400, y: 500 }];
    const input = [wire("a", "s1", "t", z(0, 200)), wire("b", "s2", "t2", z(100, 206))];
    expect([...nudgeRoutes(input, []).values()].map((r) => r.points)).toEqual([...nudgeRoutes(input, []).values()].map((r) => r.points));
  });
});
