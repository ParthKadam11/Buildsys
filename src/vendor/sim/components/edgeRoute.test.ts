import { describe, expect, it } from "vitest";
import { CARD_CLEARANCE, attachToDrawn, routeEdge, type Pt, type Rect } from "./edgeRoute";

const card = (x: number, y: number, w = 216, h = 104): Rect => ({ x, y, w, h });

/** True when an axis-aligned segment enters the rect's interior. */
function hits(p1: Pt, p2: Pt, r: Rect): boolean {
  if (Math.abs(p1.y - p2.y) < 0.01) {
    if (p1.y <= r.y || p1.y >= r.y + r.h) return false;
    return Math.max(p1.x, p2.x) > r.x && Math.min(p1.x, p2.x) < r.x + r.w;
  }
  if (p1.x <= r.x || p1.x >= r.x + r.w) return false;
  return Math.max(p1.y, p2.y) > r.y && Math.min(p1.y, p2.y) < r.y + r.h;
}

function touches(points: Pt[], r: Rect, pad = 0): boolean {
  const pr = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
  for (let i = 0; i < points.length - 1; i++) if (hits(points[i]!, points[i + 1]!, pr)) return true;
  return false;
}

/** Interior legs only: the first and last legs are the stubs on the endpoint ports. */
const interior = (pts: Pt[]) => (pts.length > 2 ? pts.slice(1, -1) : []);

describe("routeEdge bends only when it has to", () => {
  it("draws one straight run between cards that face each other at different heights", () => {
    for (const dy of [5, 30, 60]) {
      const r = routeEdge(card(0, 200), card(500, 200 + dy));
      expect(r.points).toHaveLength(2);
      expect(r.points[0]!.y).toBe(r.points[1]!.y);
    }
    const down = routeEdge(card(0, 0), card(70, 400));
    expect(down.points).toHaveLength(2);
    expect(down.points[0]!.x).toBe(down.points[1]!.x);
  });

  it("finds a clear straight run inside the shared span instead of wiggling around a neighbour", () => {
    const a = card(0, 331);
    const b = card(1000, 314);
    const grazing = card(380, 379);
    const r = routeEdge(a, b, 0, [grazing]);
    expect(r.points).toHaveLength(2);
    expect(r.tip.y).toBe(r.points[1]!.y);
    expect(touches(r.points, grazing, CARD_CLEARANCE - 1)).toBe(false);
  });

  it("holds a blocked wire's bend line while the blocker slides along, instead of chasing it", () => {
    const a = card(0, 0);
    const b = card(900, 400);
    let prev = routeEdge(a, b, 0, [card(480, 40, 60, 340)]);
    const first = JSON.stringify(prev.points);
    for (let s = 1; s <= 5; s++) {
      const r = routeEdge(a, b, 0, [card(480 + s * 8, 40, 60, 340)], { prev: prev.dir, prevPoints: prev.points });
      expect(JSON.stringify(r.points)).toBe(first);
      prev = r;
    }
  });

  it("still bends when the cards do not face each other", () => {
    const r = routeEdge(card(0, 0), card(500, 300));
    expect(r.points.length).toBeGreaterThan(2);
  });

  it("keeps side-by-side cards on their ports: out the right, into the left", () => {
    const r = routeEdge(card(0, 0), card(500, 300));
    expect(r.points[0]).toEqual({ x: 216, y: 52 });
    expect(r.dir).toBe("right");
    expect(r.tip).toEqual({ x: 498, y: 352 });
  });

  it("leaves from the bottom instead of drawing a tall Z of short stubs", () => {
    // Measured in the browser: a 46px side gap and open drawers gave two 19px stubs.
    const a = card(0, 0);
    const b = card(262, 396);
    const r = routeEdge(a, b, 0, [], { a: { ...a, h: 252 }, b: { ...b, h: 252 } });
    expect(r.points).toHaveLength(3);
    expect(r.points[0]).toEqual({ x: 108, y: 252 });
    expect(r.dir).toBe("right");
    expect(r.tip.y).toBe(448);
  });

  it("joins a steep diagonal with one corner, arriving on the target's in-port", () => {
    const b = card(300, 500);
    const r = routeEdge(card(0, 0), b);
    expect(r.points).toHaveLength(3);
    expect(r.dir).toBe("right");
    expect(r.tip.y).toBe(b.y + b.h / 2);
    expect(r.points[0]!.x).toBe(108);
  });

  it("leaves the source's side and drops onto the target when the side arrival is blocked", () => {
    const a = card(0, 0);
    const b = card(500, 300);
    const wall = card(250, 280, 120, 140);
    const r = routeEdge(a, b, 0, [wall]);
    expect(r.points).toHaveLength(3);
    expect(r.dir).toBe("down");
    expect(touches(r.points, wall, CARD_CLEARANCE - 1)).toBe(false);
  });

  it("keeps its elbow while the target is dragged a little", () => {
    const a = card(0, 0);
    let prev = routeEdge(a, card(300, 500));
    for (let s = 1; s <= 6; s++) {
      const r = routeEdge(a, card(300 - s * 8, 500 - s * 4), 0, [], { prev: prev.dir, prevPoints: prev.points });
      expect(r.points).toHaveLength(3);
      prev = r;
    }
  });
});

describe("attachToDrawn", () => {
  it("stretches a bottom exit and a bottom arrival to the drawer actually drawn", () => {
    // Reserved boxes 252 tall; drawn cards 224 (drawer without chips).
    const a = card(0, 0);
    const b = card(0, 600);
    const down = routeEdge(a, b, 0, [], { a: { ...a, h: 252 }, b: { ...b, h: 252 } });
    expect(down.points[0]!.y).toBe(252);
    const out = attachToDrawn(down, [252, 224], [852, 824]);
    expect(out.points[0]!.y).toBe(224);
    expect(out.tip).toEqual(down.tip);

    const up = routeEdge(b, a, 0, [], { a: { ...b, h: 252 }, b: { ...a, h: 252 } });
    expect(up.dir).toBe("up");
    const into = attachToDrawn(up, [852, 824], [252, 104]);
    expect(into.tip.y).toBe(106);
    expect(into.points.at(-1)!.y).toBe(114);
  });

  it("leaves a wire alone when the card is drawn at its reserved height", () => {
    const r = routeEdge(card(0, 0), card(500, 0));
    expect(attachToDrawn(r, [104, 104], [104, 104])).toBe(r);
  });
});

describe("routeEdge treats cards as hitboxes", () => {
  it("goes around a card sitting directly between source and target", () => {
    const a = card(0, 200);
    const blocker = card(400, 200);
    const b = card(800, 200);
    const r = routeEdge(a, b, 0, [blocker]);
    expect(touches(r.points, blocker, CARD_CLEARANCE - 1)).toBe(false);
    expect(r.dir).toBe("right");
    expect(r.points.at(-1)!.y).toBe(b.y + b.h / 2);
  });

  it("keeps clearance from a card just above the straight run", () => {
    const a = card(0, 200);
    const b = card(900, 200);
    const near = card(400, 130, 216, 75);
    const r = routeEdge(a, b, 0, [near]);
    expect(touches(r.points, near, CARD_CLEARANCE - 1)).toBe(false);
  });

  it("never runs through the source card's open drawer", () => {
    const a = card(400, 0);
    const aOpen = { ...a, h: a.h + 148 };
    const b = card(0, 400);
    const r = routeEdge(a, b, 0, [], { a: aOpen });
    expect(touches(interior(r.points), aOpen)).toBe(false);
  });

  it("still avoids the cards it can when another card overlaps an endpoint", () => {
    const a = card(0, 300);
    const b = card(700, 300);
    const overlapping = card(650, 250);
    const clear = card(350, 300);
    const r = routeEdge(a, b, 0, [overlapping, clear]);
    expect(touches(r.points, clear)).toBe(false);
  });

  it("stays off every card when open drawers leave only 28px between rows", () => {
    // Rows 280 apart with 252-tall cards (header + open drawer), staggered columns.
    const open = (x: number, y: number, w = 216) => card(x, y, w, 252);
    const api = open(680, 80);
    const between = open(740, 360, 298);
    const cache = open(680, 640);
    const rest = [open(80, 80, 240), open(380, 80), open(980, 80), open(140, 360), open(440, 360), open(1040, 360), open(80, 640), open(380, 640), open(980, 640, 240)];
    const r = routeEdge(card(680, 80), card(680, 640), 0, [between, ...rest], { a: api, b: cache });
    expect(touches(r.points, between)).toBe(false);
    for (const o of rest) expect(touches(r.points, o)).toBe(false);
    expect(touches(interior(r.points), api)).toBe(false);
    expect(touches(interior(r.points), cache)).toBe(false);
  });

  it("keeps some clearance in a packed grid instead of hugging card edges", () => {
    const open = (x: number, y: number) => card(x, y, 216, 252);
    const grid: Rect[] = [];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) grid.push(open(col * 300 + (row % 2 ? 60 : 0), row * 280));
    const bad: string[] = [];
    for (let i = 0; i < grid.length; i++) {
      for (let j = 0; j < grid.length; j++) {
        if (i === j) continue;
        const others = grid.filter((_, k) => k !== i && k !== j);
        const r = routeEdge({ ...grid[i]!, h: 104 }, { ...grid[j]!, h: 104 }, 0, others, { a: grid[i], b: grid[j] });
        for (const o of others) if (touches(r.points, o, 7)) bad.push(`${i}->${j} ${JSON.stringify(r.points)} hits ${JSON.stringify(o)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("enters from another side when a neighbour is parked flush against the entry side", () => {
    const a = card(0, 0);
    const b = card(900, 300);
    const flush = card(600, 300, 298);
    const r = routeEdge(a, b, 0, [flush]);
    expect(touches(r.points, flush)).toBe(false);
    expect(r.dir).not.toBe("right");
  });

  it("never touches another card across random layouts", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    let checked = 0;
    for (let t = 0; t < 300; t++) {
      // A loose grid with jitter, so cards never overlap but sit in each other's way.
      const cards: Rect[] = [];
      for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 3; row++) {
          if (rand() < 0.25) continue;
          cards.push(card(col * 380 + rand() * 60, row * 260 + rand() * 60, 216 + Math.round(rand() * 80)));
        }
      }
      if (cards.length < 3) continue;
      const i = Math.floor(rand() * cards.length);
      let j = Math.floor(rand() * cards.length);
      if (j === i) j = (j + 1) % cards.length;
      const others = cards.filter((_, k) => k !== i && k !== j);
      const r = routeEdge(cards[i]!, cards[j]!, 0, others);
      for (const o of others) expect(touches(r.points, o)).toBe(false);
      expect(touches(interior(r.points), cards[i]!)).toBe(false);
      expect(touches(interior(r.points), cards[j]!)).toBe(false);
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
  });
});
