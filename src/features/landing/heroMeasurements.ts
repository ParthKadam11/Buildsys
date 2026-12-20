import type { WorkspaceDocument } from "../../lib/domain";
import { simulateArchitecture } from "../../lib/sim/engine";
import { createBuildsysEdge, createNodeFromRegistry } from "../../lib/workspace-actions";
import { HERO_DEFAULT_RPS, HERO_LOADS, HERO_SEED, type HeroNodeId, type HeroPoint } from "./heroPoints";

const DURATION_SEC = 20;

const isHeroNode = (id: string | null): id is HeroNodeId => id === "client" || id === "server" || id === "database";

/**
 * The hero's Client -> Server -> Database design at registry defaults, run
 * through the same engine and topology builder as the workspace. Pure and
 * seeded, so every build shows the same numbers the workspace would.
 */
function chain(kinds: readonly string[]): WorkspaceDocument | null {
  const nodes = kinds.map((kind, i) => createNodeFromRegistry(kind, kind, { x: i * 300, y: 0 }));
  if (nodes.some((n) => n === null)) return null;
  return {
    version: 1,
    name: kinds.join(" -> "),
    nodes,
    edges: kinds.slice(1).map((kind, i) => createBuildsysEdge(kinds[i], kind, `e${i + 1}`)),
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  } as unknown as WorkspaceDocument;
}

export function measureHero(): HeroPoint[] {
  const doc = chain(["client", "server", "database"]);
  if (!doc) return [];

  return HERO_LOADS.map((rps) => {
    const { summary, nodes: stats } = simulateArchitecture(doc, { trafficRps: rps, durationSec: DURATION_SEC, seed: HERO_SEED });
    const byId = new Map(stats.map((n) => [n.id, n]));
    const rate = (id: string) => Math.round((byId.get(id)?.processed ?? 0) / DURATION_SEC);
    const util = (id: string) => Math.round((byId.get(id)?.utilization ?? 0) * 100);
    return {
      rps,
      p95Ms: Math.round(summary.p95Ms),
      failingPct: summary.offered > 0 ? (summary.failed / summary.offered) * 100 : 0,
      perSec: { client: Math.round(summary.offered / DURATION_SEC), server: rate("server"), database: rate("database") },
      util: { client: 0, server: util("server"), database: util("database") },
      bottleneck: isHeroNode(summary.bottleneckNodeId) ? summary.bottleneckNodeId : null,
    };
  });
}

/**
 * Database requests with a default cache in front, as a percentage of the
 * database requests without it, at the hero's default load.
 */
export function measureCacheAsideDbLoad(): number | null {
  const withCache = chain(["client", "cache", "database"]);
  const without = chain(["client", "database"]);
  if (!withCache || !without) return null;
  const dbProcessed = (doc: WorkspaceDocument) =>
    simulateArchitecture(doc, { trafficRps: HERO_DEFAULT_RPS, durationSec: DURATION_SEC, seed: HERO_SEED })
      .nodes.find((n) => n.id === "database")?.processed ?? 0;
  const base = dbProcessed(without);
  return base > 0 ? Math.round((dbProcessed(withCache) / base) * 100) : null;
}
