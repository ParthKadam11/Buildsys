/** One load level of the hero preview, every figure read from an engine run. */
export interface HeroPoint {
  rps: number;
  p95Ms: number;
  failingPct: number;
  /** Requests per second each card handled (client: offered). */
  perSec: Record<HeroNodeId, number>;
  /** Engine snapshot utilisation at the end of the run, 0..100. */
  util: Record<HeroNodeId, number>;
  /** The engine's own bottleneck pick for this run. */
  bottleneck: HeroNodeId | null;
}

export type HeroNodeId = "client" | "server" | "database";

/** Load levels the hero slider steps through; dense around the database's knee. */
export const HERO_LOADS = [10, 25, 50, 100, 125, 150, 175, 200, 300, 500, 1000] as const;
export const HERO_DEFAULT_RPS = 100;
export const HERO_SEED = 1;
