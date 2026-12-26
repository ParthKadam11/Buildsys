import { formatRateBare } from "../../vendor/sim/components/format";
import type { NodeKind, NodeStats } from "../../vendor/sim/sim/types";

/**
 * What one unit of offered load means on a given canvas, and which live
 * figures describe that system.
 *
 * The client node always emits "requests", but a request is only an HTTP
 * call on a web design. Driving an RL agent, each one is an action that
 * advances the environment one step; feeding a chunker, each one is a
 * document; in front of a retriever, a query. The workspace top bar names
 * the load after the first component the traffic reaches that defines its
 * unit, and shows the figures that field itself reports: TTFT/TPOT/tok/s
 * for LLM serving (vLLM benchmark set), steps/s, episodes and return for RL,
 * docs and chunks for ingestion. Every figure is read from the snapshot.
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

export interface WorkloadNode {
  id: string;
  kind: NodeKind;
}

interface WorkloadEdge {
  from: string;
  to: string;
}

/** The system-wide figures the engine publishes for every run. */
export interface SystemReading {
  p95: number;
  goodputRps: number;
  errorRate: number;
  lostRps: number;
}

export interface MetricInput {
  system: SystemReading;
  nodes: readonly WorkloadNode[];
  stats: Readonly<Record<string, NodeStats>>;
}

export interface Reading {
  value: string;
  unit: string;
  alert?: "true" | "warn";
}

export interface TopMetric {
  key: string;
  label: string;
  title: string;
  read: (input: MetricInput) => Reading | null;
}

/** Offered-load slider bounds: log scale between min and max. */
export interface LoadRange {
  min: number;
  max: number;
  ticks: readonly number[];
}

export interface WorkloadProfile {
  id: WorkloadId;
  /** Unit after the load value, e.g. "steps/s". */
  unit: string;
  /** Plural noun for titles and screen readers, e.g. "environment steps". */
  noun: string;
  range: LoadRange;
  /** Live figures for this workload, in display order (Time is appended by the bar). */
  metrics: readonly TopMetric[];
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
  sandbox: "jobs",
  curriculum: "episodes",
  selfplay: "matches",
  finetune: "jobs",
};

/*
 * Slider ceilings. 5k/s is the engine's live-mode ceiling for every
 * workload (the original slider's max). Lower ceilings are where the unit
 * is a heavy item: LLM requests and documents (each one holds a GPU or an
 * embedding batch for tens of ms to seconds) and training batches/jobs
 * (seconds to hours each). Every built-in lesson's load fits inside its
 * range (largest: 120 LLM req/s, 120 transitions/s, 2 batches/s, 1 job/s).
 */
const WIDE: LoadRange = { min: 1, max: 5000, ticks: [1, 10, 100, 1000, 5000] };
const THOUSAND: LoadRange = { min: 1, max: 1000, ticks: [1, 10, 100, 1000] };
const HUNDRED: LoadRange = { min: 1, max: 100, ticks: [1, 10, 100] };

const BASE: Record<WorkloadId, { unit: string; noun: string; range: LoadRange }> = {
  requests: { unit: "req/s", noun: "requests", range: WIDE },
  llm: { unit: "req/s", noun: "model requests", range: THOUSAND },
  queries: { unit: "queries/s", noun: "queries", range: WIDE },
  docs: { unit: "docs/s", noun: "documents", range: THOUSAND },
  steps: { unit: "steps/s", noun: "environment steps", range: WIDE },
  transitions: { unit: "trans/s", noun: "transitions", range: WIDE },
  batches: { unit: "batches/s", noun: "minibatches", range: HUNDRED },
  responses: { unit: "resp/s", noun: "responses", range: THOUSAND },
  episodes: { unit: "eps/s", noun: "episodes", range: THOUSAND },
  matches: { unit: "matches/s", noun: "matches", range: THOUSAND },
  jobs: { unit: "jobs/s", noun: "training jobs", range: HUNDRED },
};

/* ---- readings -------------------------------------------------------- */

function rate(v: number): Reading {
  return { value: formatRateBare(v), unit: "/s" };
}

function ms(v: number): Reading {
  if (v >= 1000) return { value: (v / 1000).toFixed(1), unit: "s" };
  return { value: v < 10 ? v.toFixed(1).replace(/\.0$/, "") : String(Math.round(v)), unit: "ms" };
}

function pct(fraction: number): Reading {
  return { value: (fraction * 100).toFixed(1), unit: "%" };
}

function plain(v: number, digits = 0): Reading {
  return { value: v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }), unit: "" };
}

function errAlert(e: number): Reading["alert"] {
  return e > 0.05 ? "true" : e > 0.01 ? "warn" : undefined;
}

/** Sum of a stat over the nodes of the given kinds; null when none exist. */
function sumOf(input: MetricInput, kinds: readonly NodeKind[], pick: (s: NodeStats) => number | undefined): number | null {
  let sum = 0;
  let any = false;
  for (const n of input.nodes) {
    if (!kinds.includes(n.kind)) continue;
    const s = input.stats[n.id];
    if (!s) continue;
    const v = pick(s);
    if (v === undefined || !Number.isFinite(v)) continue;
    sum += v;
    any = true;
  }
  return any ? sum : null;
}

/**
 * Mean of a stat over the nodes of the given kinds, weighted by each node's
 * own throughput weight so a busy replica counts for more than an idle one.
 * Nodes reporting 0 (no traffic yet) are left out; null when nothing reports.
 */
function meanOf(
  input: MetricInput,
  kinds: readonly NodeKind[],
  pick: (s: NodeStats) => number | undefined,
  weight: (s: NodeStats) => number,
): number | null {
  let num = 0;
  let den = 0;
  let plainSum = 0;
  let plainN = 0;
  for (const n of input.nodes) {
    if (!kinds.includes(n.kind)) continue;
    const s = input.stats[n.id];
    if (!s) continue;
    const v = pick(s);
    if (v === undefined || !Number.isFinite(v) || v === 0) continue;
    const w = Math.max(0, weight(s));
    num += v * w;
    den += w;
    plainSum += v;
    plainN += 1;
  }
  if (den > 0) return num / den;
  return plainN > 0 ? plainSum / plainN : null;
}

const or = <T,>(v: number | null, f: (x: number) => T): T | null => (v === null ? null : f(v));

/* ---- shared metrics ------------------------------------------------- */

const p95 = (what: string): TopMetric => ({
  key: "p95",
  label: "p95",
  title: `p95 latency: 95% of ${what} finish within this time`,
  read: ({ system }) => ms(system.p95),
});

const goodput = (label: string, noun: string): TopMetric => ({
  key: "goodput",
  label,
  title: `Successful ${noun} per second`,
  read: ({ system }) => rate(system.goodputRps),
});

const failing = (noun: string): TopMetric => ({
  key: "failing",
  label: "Failing",
  title: `Share of ${noun} failing or timing out right now. Amber over 1%, red over 5% - some designs run 1-2% errors by design.`,
  read: ({ system }) => ({ ...pct(system.errorRate), alert: errAlert(system.errorRate) }),
});

const lost = (noun: string): TopMetric => ({
  key: "lost",
  label: "Lost",
  title: `${noun[0].toUpperCase()}${noun.slice(1)} failing per second right now (windowed offered rate x failing share - queued ones still in flight are not lost)`,
  read: ({ system }) => ({ ...rate(system.lostRps), alert: errAlert(system.errorRate) }),
});

/* ---- per-workload metric sets ----------------------------------------- */

function metricsFor(id: WorkloadId, kinds: ReadonlySet<NodeKind>): TopMetric[] {
  const noun = BASE[id].noun;
  const has = (k: NodeKind) => kinds.has(k);

  const tokens: TopMetric | null = has("inference")
    ? {
        key: "tokens",
        label: "Tokens",
        title: "Output tokens generated per second, summed over every inference node",
        read: (i) => or(sumOf(i, ["inference"], (s) => s.outTokRate), (v) => ({ ...rate(v), unit: "tok/s" })),
      }
    : has("specdecode")
      ? {
          key: "tokens",
          label: "Tokens",
          title: "Tokens accepted per second, summed over every speculative decoder",
          read: (i) => or(sumOf(i, ["specdecode"], (s) => s.effectiveTokPerS), (v) => ({ ...rate(v), unit: "tok/s" })),
        }
      : null;

  switch (id) {
    case "llm": {
      if (!has("inference")) {
        return [p95(noun), goodput("Goodput", noun), ...(tokens ? [tokens] : []), failing(noun), lost(noun)];
      }
      const ttft: TopMetric = {
        key: "ttft",
        label: "TTFT",
        title: "Time to first token: mean over inference nodes, weighted by their throughput (queue wait + prefill)",
        read: (i) => or(meanOf(i, ["inference"], (s) => s.ttftMeanMs, (s) => s.throughput), ms),
      };
      const tpot: TopMetric = {
        key: "tpot",
        label: "TPOT",
        title: "Time per output token: mean decode step over self-hosted inference nodes (hosted APIs report no decode steps)",
        read: (i) => or(meanOf(i, ["inference"], (s) => s.tpotMeanMs, (s) => s.throughput), ms),
      };
      return [ttft, tpot, tokens!, goodput("Goodput", noun), failing(noun)];
    }

    case "queries":
      return [p95(noun), goodput("QPS", noun), ...(tokens ? [tokens] : []), failing(noun), lost(noun)];

    case "docs": {
      const out: TopMetric[] = [goodput("Indexed", noun)];
      out.push({
        key: "chunks",
        label: "Chunks",
        title: "Chunks emitted per second, summed over every chunker",
        read: (i) => or(sumOf(i, ["chunker"], (s) => s.chunksPerS), rate),
      });
      if (has("embedding")) {
        out.push({
          key: "embedTok",
          label: "Embed",
          title: "Tokens embedded per second, summed over every embedding model",
          read: (i) => or(sumOf(i, ["embedding"], (s) => s.tokenRate), (v) => ({ ...rate(v), unit: "tok/s" })),
        });
      }
      out.push(failing(noun), lost(noun));
      return out;
    }

    case "steps": {
      const out: TopMetric[] = [goodput("SPS", noun)];
      if (has("env") || has("menv")) {
        out.push(
          {
            key: "episodes",
            label: "Episodes",
            title: "Episodes finished per second, summed over every environment",
            read: (i) =>
              or(
                (sumOf(i, ["env"], (s) => s.episodesRate) ?? 0) + (sumOf(i, ["menv"], (s) => s.jointEpisodesPerS) ?? 0),
                rate,
              ),
          },
          {
            key: "return",
            label: "Return",
            title: "Mean return of finished episodes, weighted by each environment's episode rate",
            read: (i) =>
              or(
                meanOf(i, ["env", "menv"], (s) => s.meanReturn, (s) => (s.episodesRate ?? 0) + (s.jointEpisodesPerS ?? 0)),
                (v) => plain(v, 2),
              ),
          },
        );
        if (has("env")) {
          out.push({
            key: "epLen",
            label: "Ep length",
            title: "Mean steps per finished episode",
            read: (i) => or(meanOf(i, ["env"], (s) => s.meanSteps, (s) => s.episodesRate ?? 0), (v) => ({ ...plain(v), unit: "steps" })),
          });
        }
      }
      if (has("venv")) {
        out.push({
          key: "envSteps",
          label: "Env steps",
          title: "Sub-environment steps per second: each request steps every copy in a vectorized env",
          read: (i) => or(sumOf(i, ["venv"], (s) => s.stepsPerS), rate),
        });
      }
      if (out.length === 1) out.push(p95(noun));
      out.push(failing(noun));
      return out;
    }

    case "transitions": {
      const out: TopMetric[] = [goodput("Stored", noun)];
      if (has("replay")) {
        out.push(
          {
            key: "buffered",
            label: "Buffered",
            title: "Transitions waiting in replay buffers",
            read: (i) => or(sumOf(i, ["replay"], (s) => s.bufferedDepth), (v) => plain(v)),
          },
          {
            key: "sampled",
            label: "Sampled",
            title: "Transitions drawn into training minibatches per second",
            read: (i) => or(sumOf(i, ["replay"], (s) => s.sampledPerS), rate),
          },
        );
      }
      if (has("rewardshaper")) {
        out.push({
          key: "shaped",
          label: "Shaped",
          title: "Mean shaped reward per transition",
          read: (i) => or(meanOf(i, ["rewardshaper"], (s) => s.shapedRewardMean, (s) => s.shapedPerS ?? 0), (v) => plain(v, 3)),
        });
      }
      out.push(failing(noun));
      return out;
    }

    case "batches":
      return [
        goodput("Trained", noun),
        {
          key: "training",
          label: "Training",
          title: "Minibatches in a training step right now, summed over every trainer",
          read: (i) => or(sumOf(i, ["rltrainer"], (s) => s.inFlight), (v) => plain(v)),
        },
        {
          key: "costBatch",
          label: "Cost",
          title: "Mean GPU cost per minibatch step",
          read: (i) => or(meanOf(i, ["rltrainer"], (s) => s.costPerBatchUsd, (s) => s.jobsDonePerS ?? 0), (v) => ({ value: `$${v.toFixed(4)}`, unit: "" })),
        },
        p95(noun),
        failing(noun),
      ];

    case "responses":
      return [
        goodput("Scored", noun),
        {
          key: "score",
          label: "Score",
          title: "Mean reward-model score, weighted by each model's scoring rate",
          read: (i) => or(meanOf(i, ["rewardmodel"], (s) => s.meanScore, (s) => s.scoredPerS ?? 0), (v) => plain(v, 3)),
        },
        p95(noun),
        failing(noun),
      ];

    case "episodes":
      return [
        goodput("Scheduled", noun),
        {
          key: "difficulty",
          label: "Difficulty",
          title: "Current curriculum difficulty",
          read: (i) => or(meanOf(i, ["curriculum"], (s) => s.currentDifficultyPct, (s) => s.episodesScheduled ?? 0), (v) => pct(v / 100)),
        },
        p95(noun),
        failing(noun),
      ];

    case "matches":
      return [
        goodput("Played", noun),
        {
          key: "elo",
          label: "Elo",
          title: "Current Elo of the learning policy",
          read: (i) => or(meanOf(i, ["selfplay"], (s) => s.currentElo, (s) => s.matchesPerS ?? 0), (v) => plain(v)),
        },
        {
          key: "win",
          label: "Win rate",
          title: "Share of matches won against the opponent pool",
          read: (i) => or(meanOf(i, ["selfplay"], (s) => s.winRate, (s) => s.matchesPerS ?? 0), pct),
        },
        failing(noun),
      ];

    case "jobs":
      return [
        {
          key: "running",
          label: "Running",
          title: "Fine-tuning jobs training right now",
          read: (i) => or(sumOf(i, ["finetune"], (s) => s.inFlight), (v) => plain(v)),
        },
        {
          key: "done",
          label: "Done",
          title: "Jobs finished per hour",
          read: ({ system }) => ({ value: formatRateBare(system.goodputRps * 3600), unit: "/h" }),
        },
        {
          key: "costRun",
          label: "Cost",
          title: "Training cost per run (tokens × epochs × price)",
          read: (i) => or(meanOf(i, ["finetune"], (s) => s.costPerRunUsd, () => 1), (v) => ({ value: `$${v.toFixed(2)}`, unit: "" })),
        },
        failing(noun),
      ];

    case "requests":
    default:
      return [p95(noun), goodput("Goodput", noun), failing(noun), lost(noun)];
  }
}

/* ---- profile ----------------------------------------------------------- */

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
  return { id, ...BASE[id], metrics: metricsFor(id, new Set(kindOf.values())) };
}

/** Clamp an offered load into the workload's slider range. */
export function clampLoad(range: LoadRange, v: number): number {
  return Math.min(range.max, Math.max(range.min, Math.round(v)));
}

/** Slider position 0..1 for a load, log scale. */
export function loadToPos(range: LoadRange, v: number): number {
  const c = Math.min(range.max, Math.max(range.min, v));
  return Math.log(c / range.min) / Math.log(range.max / range.min);
}

/** Load for a slider position 0..1, log scale. */
export function posToLoad(range: LoadRange, pos: number): number {
  return clampLoad(range, range.min * Math.pow(range.max / range.min, pos));
}
