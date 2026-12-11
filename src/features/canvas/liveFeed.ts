import { useSyncExternalStore } from "react";
import type { SimSnapshot, Topology } from "../../vendor/breakscale/sim/types";

/**
 * The engine's live view, published by the canvas adapter on each snapshot so
 * overlays that judge the run (lessons, tasks) can read it without forcing the
 * whole workspace to re-render.
 */
export interface LiveFeed {
  topology: Topology;
  snapshot: SimSnapshot | null;
}

let feed: LiveFeed = { topology: { nodes: [], edges: [] }, snapshot: null };
const listeners = new Set<() => void>();

export function publishLiveFeed(next: LiveFeed): void {
  if (next.topology === feed.topology && next.snapshot === feed.snapshot) return;
  feed = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLiveFeed(): LiveFeed {
  return useSyncExternalStore(subscribe, () => feed, () => feed);
}
