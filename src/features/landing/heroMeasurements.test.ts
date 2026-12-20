import { describe, expect, it } from "vitest";
import { measureCacheAsideDbLoad, measureHero } from "./heroMeasurements";
import { HERO_DEFAULT_RPS, HERO_LOADS } from "./heroPoints";

describe("hero measurements", () => {
  const points = measureHero();

  it("measures every load level, including the default", () => {
    expect(points.map((p) => p.rps)).toEqual([...HERO_LOADS]);
    expect(points.some((p) => p.rps === HERO_DEFAULT_RPS)).toBe(true);
  });

  it("is reproducible: same design and seed, same numbers", () => {
    expect(measureHero()).toEqual(points);
  });

  it("shows a healthy system at the default load and an overloaded one at the top", () => {
    const base = points.find((p) => p.rps === HERO_DEFAULT_RPS)!;
    const top = points.at(-1)!;
    expect(base.failingPct).toBeLessThan(1);
    expect(top.failingPct).toBeGreaterThan(base.failingPct);
    expect(top.p95Ms).toBeGreaterThan(base.p95Ms);
    expect(base.perSec.client).toBe(HERO_DEFAULT_RPS);
  });

  it("measures a cache taking load off the database", () => {
    const pct = measureCacheAsideDbLoad();
    expect(pct).not.toBeNull();
    expect(pct!).toBeGreaterThan(0);
    expect(pct!).toBeLessThan(100);
  });
});
