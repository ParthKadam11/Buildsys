import type { NodeKind, NodeStats } from "../../vendor/sim/sim/types";

/**
 * What one unit of offered load means on a given canvas.
 *
 * The client node always emits "requests", but a request is only an HTTP
 * call on a web design. Driving an RL agent, each one is an action that
 * advances the environment one step; feeding a chunker, each one is a
 * document; in front of a retriever, a query. The workspace top bar names
 * the load after the first component the traffic reaches that defines its
 * unit, so the slider reads in the terms the component itself works in.
 */
export type WorkloadId =
  | "requests"
  | "llm"
  | "queries"
  | "docs"
  | "steps"
  | "transitions"
  | "batches"
  | "responses"
  | "episodes"
  | "matches"
  | "jobs";

export interface WorkloadExtra {
  /** Short top-bar label, e.g. "Tokens". */
  label: string;
  /** Unit printed after the value, e.g. "tok/s". */
  unit: string;
  title: string;
  read: (stats: NodeStats, kind: NodeKind) => number | null;
}

export interface WorkloadProfile {
  id: WorkloadId;
  /** Unit after the load value, e.g. "steps/s". */
  unit: string;
  /** Plural noun for titles and screen readers, e.g. "environment steps". */
  noun: string;
  /** One extra measured top-bar figure for this workload, if any. */
  extra: WorkloadExtra | null;
}

/**
 * The unit each kind works in, for kinds whose unit is not a plain request.
 * Kinds left out (load balancers, gateways, queues, embedding, tracers...)
 * pass the unit through, so the walk keeps going past them.
 */
const UNIT_OF: Partial<Record<NodeKind, WorkloadId>> = {
  inference: "llm",
  batch: "llm",
  kvcache: "llm",
  specdecode: "llm",
  compress: "llm",
  modelrouter: "llm",
  retriever: "queries",
  reranker: "queries",
  decomposer: "queries",
  intent: "queries",
  chunker: "docs",
  agent: "steps",
  env: "steps",
  menv: "steps",
  venv: "steps",
  replay: "transitions",
  rewardshaper: "transitions",
  rltrainer: "batches",
  rewardmodel: "responses",
  curriculum: "episodes",
  selfplay: "matches",
  finetune: "jobs",
};

const tokens: WorkloadExtra = {
  label: "Tokens",
  unit: "tok/s",
  title: "Output tokens generated per second, summed over every inference node",
  read: (s, kind) => (kind === "inference" ? s.outTokRate ?? 0 : null),
};

const draftTokens: WorkloadExtra = {
  label: "Tokens",
  unit: "tok/s",
  title: "Tokens accepted per second, summed over every speculative decoder",
  read: (s, kind) => (kind === "specdecode" ? s.effectiveTokPerS ?? 0 : null),
};

const episodes: WorkloadExtra = {
  label: "Episodes",
  unit: "/s",
  title: "Episodes finished per second, summed over every environment",
  read: (s, kind) =>
    kind === "env" ? s.episodesRate ?? 0 : kind === "menv" ? s.jointEpisodesPerS ?? 0 : null,
};

const envSteps: WorkloadExtra = {
  label: "Env steps",
  unit: "/s",
  title: "Sub-environment steps per second: each request steps every copy in a vectorized env",
  read: (s, kind) => (kind === "venv" ? s.stepsPerS ?? 0 : null),
};

const chunks: WorkloadExtra = {
  label: "Chunks",
  unit: "/s",
  title: "Chunks emitted per second, summed over every chunker",
  read: (s, kind) => (kind === "chunker" ? s.chunksPerS ?? 0 : null),
};

const BASE: Record<WorkloadId, { unit: string; noun: string }> = {
  requests: { unit: "req/s", noun: "requests" },
  llm: { unit: "req/s", noun: "model requests" },
  queries: { unit: "queries/s", noun: "queries" },
  docs: { unit: "docs/s", noun: "documents" },
  steps: { unit: "steps/s", noun: "environment steps" },
  transitions: { unit: "trans/s", noun: "transitions" },
  batches: { unit: "batches/s", noun: "minibatches" },
  responses: { unit: "resp/s", noun: "responses" },
  episodes: { unit: "eps/s", noun: "episodes" },
  matches: { unit: "matches/s", noun: "matches" },
  jobs: { unit: "jobs/s", noun: "training jobs" },
};

interface WorkloadNode {
  id: string;
  kind: NodeKind;
}

interface WorkloadEdge {
  from: string;
  to: string;
}

/** The unit the traffic from one client is first measured in, breadth-first. */
function unitFromClient(start: string, kindOf: Map<string, NodeKind>, out: Map<string, string[]>): WorkloadId {
  const seen = new Set([start]);
  let frontier = [start];
  while (frontier.length > 0) {
    const next: string[] = [];
    let found: WorkloadId | null = null;
    for (const id of frontier) {
      for (const to of out.get(id) ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        const kind = kindOf.get(to);
        const unit = kind ? UNIT_OF[kind] : undefined;
        if (unit && found === null) found = unit;
        next.push(to);
      }
    }
    if (found) return found;
    frontier = next;
  }
  return "requests";
}

function extraFor(id: WorkloadId, kinds: ReadonlySet<NodeKind>): WorkloadExtra | null {
  switch (id) {
    case "llm":
    case "queries":
      if (kinds.has("inference")) return tokens;
      if (kinds.has("specdecode")) return draftTokens;
      return null;
    case "steps":
      if (kinds.has("env") || kinds.has("menv")) return episodes;
      if (kinds.has("venv")) return envSteps;
      return null;
    case "docs":
      return kinds.has("chunker") ? chunks : null;
    default:
      return null;
  }
}

/**
 * The workload a canvas runs. Several clients feeding different units
 * (an ingest client and a query client on one RAG canvas) have no single
 * honest unit, so the bar falls back to plain requests.
 */
export function workloadProfile(nodes: readonly WorkloadNode[], edges: readonly WorkloadEdge[]): WorkloadProfile {
  const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));
  const out = new Map<string, string[]>();
  for (const e of edges) {
    const list = out.get(e.from);
    if (list) list.push(e.to);
    else out.set(e.from, [e.to]);
  }
  const units = new Set(
    nodes.filter((n) => n.kind === "client").map((n) => unitFromClient(n.id, kindOf, out)),
  );
  const id: WorkloadId = units.size === 1 ? [...units][0] : "requests";
  return { id, ...BASE[id], extra: extraFor(id, new Set(kindOf.values())) };
}

/** The extra figure summed over the snapshot's nodes, or null when none report it. */
export function readExtra(
  extra: WorkloadExtra,
  nodes: readonly WorkloadNode[],
  stats: Readonly<Record<string, NodeStats>>,
): number | null {
  let sum = 0;
  let any = false;
  for (const n of nodes) {
    const s = stats[n.id];
    if (!s) continue;
    const v = extra.read(s, n.kind);
    if (v === null || !Number.isFinite(v)) continue;
    sum += v;
    any = true;
  }
  return any ? sum : null;
}
