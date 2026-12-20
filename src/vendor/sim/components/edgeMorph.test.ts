import { describe, expect, it } from "vitest";
import { blend, easeOut, resample, shapeChanged } from "./edgeMorph";
import { routeEdge, type Pt } from "./edgeRoute";

const card = (x: number, y: number, w = 216, h = 104) => ({ x, y, w, h });

describe("edge morph", () => {
  it("eases from 0 to 1 without going backwards", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    let last = 0;
    for (let i = 1; i <= 20; i++) {
      const v = easeOut(i / 20);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
    // Ease-out: well past halfway at the halfway mark.
    expect(easeOut(0.5)).toBeGreaterThan(0.75);
  });

  it("pins every frame to the live endpoints", () => {
    const from = resample([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
    const to = resample([{ x: 10, y: 5 }, { x: 10, y: 200 }, { x: 300, y: 200 }]);
    for (const e of [0, 0.3, 0.7, 1]) {
      const f = blend(from, to, e);
      expect(f[0]).toEqual(to[0]);
      expect(f.at(-1)!.x).toBeCloseTo(to.at(-1)!.x);
      expect(f.at(-1)!.y).toBeCloseTo(to.at(-1)!.y);
    }
  });

  it("shows a rigidly moved wire exactly where it is, with no lag", () => {
    const shape: Pt[] = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 80 }, { x: 120, y: 80 }];
    const from = resample(shape);
    const to = resample(shape.map((p) => ({ x: p.x + 37, y: p.y - 12 })));
    const f = blend(from, to, 0.1);
    f.forEach((p, i) => {
      expect(p.x).toBeCloseTo(to[i]!.x);
      expect(p.y).toBeCloseTo(to[i]!.y);
    });
  });

  it("treats a card following the cursor as a move and a side switch as a morph", () => {
    const a = card(0, 0);
    const r1 = routeEdge(a, card(500, 300));
    const r2 = routeEdge(a, card(506, 304));
    expect(shapeChanged(r1, r2)).toBe(false);
    const r3 = routeEdge(a, card(40, 400));
    expect(shapeChanged(r1, r3)).toBe(true);
  });
});

describe("route side hysteresis", () => {
  it("holds its axis while a dragged card crosses the diagonal", () => {
    // Lane 1 (one wire of a two-way pair) never takes an elbow, so the side rule shows.
    const a = card(0, 0);
    expect(routeEdge(a, card(400, 230), 1).dir).toBe("right");
    expect(routeEdge(a, card(400, 230), 1, [], { prev: "down" }).dir).toBe("down");
    expect(routeEdge(a, card(400, 260), 1).dir).toBe("down");
    expect(routeEdge(a, card(400, 260), 1, [], { prev: "right" }).dir).toBe("right");
    // Far enough past the diagonal, the held route lets go.
    expect(routeEdge(a, card(400, 340), 1, [], { prev: "right" }).dir).toBe("down");
  });
});
