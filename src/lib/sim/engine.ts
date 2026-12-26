import { Engine } from "../../vendor/sim/sim/engine";
import type { FailureReason, NodeKind, SimSnapshot, Topology } from "../../vendor/sim/sim/types";
import type { ComponentCategory, WorkspaceDocument } from "../domain";
import { getComponentDefinition } from "../registry";
import { buildTopology, OUR_TO_THEIRS } from "./topology";

/**
 * Batch simulation: the vendored simulation engine run headlessly to
 * completion. This replaces Buildsys's original hand-rolled engine, whose
 * queueing/cache/async semantics had drifted from the live canvas - batch
 * and live now run the identical engine through the identical topology
 * builder, so the same document, seed and settings give the same numbers.
 *
 * Exact run totals (arrived/completed/failed, per-reason failure counts and
 * every successful request's end-to-end latency) come from the engine's
 * tally, not from sampling the live snapshot windows.
 */

export interface SimFault {
  nodeId: string;
  type: "crash" | "slow" | "stall";
  fromSec: number;
  toSec: number;
}

export interface SimulateOptions {
  trafficRps: number;
  durationSec: number;
  seed: number;
  timeoutMs?: number;
  maxRetries?: number;
  faults?: SimFault[];
}

export interface NodeSimStats {
  id: string;
  label: string;
  type: string;
  category: ComponentCategory | string;
  processed: number;
  failed: number;
  /** Estimated lifetime hits (processed × vendor's windowed hitRate); UI shows cacheHitRate. */
  droppedCacheHits: number;
  /** Vendor snapshot hit rate (recent window), 0..1. Cache/CDN kinds only. */
  cacheHitRate: number;
  /** Mean of the vendor's smoothed utilisation, sampled once per simulated second, 0..1+. */
  utilization: number;
  /** Highest sampled utilisation over the run. */
  peakUtilization: number;
  /** Queue depth the engine sheds at (replica-scaled); 0 for kinds without a queue. */
  queueLimit: number;
  /** Database only: mean write-lock wait per write over the per-second samples, ms. */
  lockWaitMs?: number;
  /** Sharded store only: mean over the per-second samples of the busiest shard's utilisation. */
  hottestShardUtilization?: number;
  /** Mean queue depth over the run, sampled once per simulated second. */
  avgQueueDepth: number;
  /** Deepest queue seen over the run, sampled once per simulated second and at the end. */
  maxQueueDepth: number;
  /**
   * Mean latency of every request this node completed over the whole run:
   * its own work plus the downstream calls it waited on, not the time spent
   * in its own queue (see avgQueueWaitMs).
   */
  avgLatencyMs: number;
  /**
   * Mean wait in this node's queue, by Little's law: avgQueueDepth ÷ requests
   * settled per second. Counts requests still waiting when the run ends, so
   * under a growing backlog it exceeds the wait of completed requests alone.
   */
  avgQueueWaitMs: number;
  /** p50 latency over the engine's trailing 5 s window at the end of the run. */
  p50LatencyMs: number;
  /** Queue depth at the end of the run. */
  queueBuffered: number;
  jobsCompleted: number;
  /** Vectordb memory from config: K×1000×dims×4B / tierFactor. */
  vectorMemoryBytes?: number;
  stepTimeMs?: number;
  stragglerWaitMs?: number;
  weightSyncOverheadPct?: number;
  policyStaleness?: number;
  gpuIdleBubblePct?: number;
  policyVersion?: number;
  refModelKlMs?: number;
  timeoutsPerS?: number;
  oomsPerS?: number;
  coldStartsPerS?: number;
  testFailRate?: number;
}

export interface SeriesPoint {
  tSec: number;
  completed: number;
  failed: number;
  avgLatencyMs: number;
}

export interface SimSummary {
  offered: number;
  completed: number;
  failed: number;
  inflight: number;
  acceptedAsync: number;
  jobsCompleted: number;
  /** Upstream does not count individual retries in its tally; always 0 here. */
  retries: number;
  abandoned: number;
  successRate: number;
  meanLatencyMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  failureReasons: Record<string, number>;
  bottleneckNodeId: string | null;
  bottleneckLabel: string | null;
  explanations: string[];
}

export interface SimResult {
  summary: SimSummary;
  nodes: NodeSimStats[];
  series: SeriesPoint[];
  options: Required<Omit<SimulateOptions, "transitMs">>;
}

/** Kept for the legacy traffic-dots component's type import. */
export interface EdgeDotStats {
  sentRate: number;
  mix: [number, number, number, number, number];
  retryShare: number;
}

/** Hard ceiling on generated requests per run, matching the old engine's guard. */
const MAX_OFFERED = 1_000_000;

const REASON_LABELS: Partial<Record<FailureReason, string>> = {
  error: "Component errors",
  shed: "Load shedding (full queues)",
  timeout: "Timeouts",
  "no-route": "No route to a downstream component",
  depth: "Request loops (hop ceiling)",
  throttled: "Rate limiting",
  rejected: "Circuit breakers open",
  crashed: "Crashed components",
  partitioned: "Cut connections",
  "packet-loss": "Packet loss",
  "region-down": "Region unavailable",
  "conn-refused": "Connection refusals",
  unauthorized: "Failed authentication at a gateway",
  "bulkhead-full": "Bulkhead pools full",
  "acquire-timeout": "Bulkhead wait timeouts",
  deprioritized: "Load shedding (low-priority traffic)",
};

/** Failure reasons a single gate kind refuses with, so the cause names the gate. */
const GATE_KINDS: Partial<Record<FailureReason, readonly NodeKind[]>> = {
  throttled: ["apigateway", "ratelimiter", "loadshedder"],
  deprioritized: ["loadshedder"],
  "conn-refused": ["websocket"],
  rejected: ["breaker"],
  "bulkhead-full": ["bulkhead"],
  "acquire-timeout": ["bulkhead"],
  unauthorized: ["apigateway"],
};

function percentile(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** Throws the reason a run cannot start: no client, or more requests than the run ceiling. */
export function assertRunnable(document: WorkspaceDocument, trafficRps: number, durationSec: number): void {
  if (!document.nodes.some((n) => n.data.registryType === "client")) {
    throw new Error("Simulation needs an entry component: add a Client to generate traffic.");
  }
  const estimatedOffered = trafficRps * durationSec;
  if (estimatedOffered > MAX_OFFERED) {
    throw new Error(
      `Run too large: ${Math.round(estimatedOffered).toLocaleString()} offered requests exceeds the ${MAX_OFFERED.toLocaleString()} limit. Reduce traffic or duration.`,
    );
  }
}

/**
 * The run itself, one 100 ms engine step per iteration. Yields the share of
 * simulated time done so a caller can report progress or give the event loop
 * a turn; returns the result. Both drivers below run exactly this, so sync
 * and async runs of the same inputs give identical numbers.
 */
function* runSimulation(document: WorkspaceDocument, options: SimulateOptions): Generator<number, SimResult, void> {
  const { trafficRps, durationSec, seed, timeoutMs = 0, maxRetries = 0, faults = [] } = options;
  assertRunnable(document, trafficRps, durationSec);

  const topology = buildTopology(document, { trafficRps, timeoutMs, retries: maxRetries, faults });
  const engine = new Engine(topology, seed);

  const durationMs = Math.round(durationSec * 1000);
  const sampleEverySec = durationSec > 120 ? Math.ceil(durationSec / 120) : 1;
  const series: SeriesPoint[] = [];
  const queueSum = new Map<string, number>();
  const queueMax = new Map<string, number>();
  const utilSum = new Map<string, number>();
  const utilMax = new Map<string, number>();
  const lockSum = new Map<string, number>();
  const hotShardSum = new Map<string, number>();
  let queueSamples = 0;
  const sampleQueues = (snap: SimSnapshot) => {
    for (const node of document.nodes) {
      const st = snap.nodes[node.id];
      const q = st?.queued ?? 0;
      const u = st?.utilization ?? 0;
      queueSum.set(node.id, (queueSum.get(node.id) ?? 0) + q);
      queueMax.set(node.id, Math.max(queueMax.get(node.id) ?? 0, q));
      utilSum.set(node.id, (utilSum.get(node.id) ?? 0) + u);
      utilMax.set(node.id, Math.max(utilMax.get(node.id) ?? 0, u));
      if (st?.lockWaitMs !== undefined) lockSum.set(node.id, (lockSum.get(node.id) ?? 0) + st.lockWaitMs);
      if (st?.shardUtilization && st.shardUtilization.length > 0) {
        hotShardSum.set(node.id, (hotShardSum.get(node.id) ?? 0) + Math.max(...st.shardUtilization));
      }
    }
  };

  engine.startTally();
  let elapsed = 0;
  let lastSampleSec = 0;
  let lastTallyCompleted = 0;
  let failedSoFar = 0;
  while (elapsed < durationMs) {
    const step = Math.min(100, durationMs - elapsed);
    engine.advance(step);
    elapsed += step;

    if (elapsed % 1000 === 0) {
      sampleQueues(engine.snapshot());
      queueSamples++;
    }

    const sec = Math.floor(elapsed / 1000);
    if (sec >= lastSampleSec + sampleEverySec && elapsed % 1000 === 0) {
      const tally = engine.readTally();
      const completedNow = tally?.completed ?? 0;
      const latencies = tally ? tally.latencies : new Float64Array(0);
      let sliceMean = 0;
      const slice = latencies.subarray(lastTallyCompleted, completedNow);
      if (slice.length > 0) {
        let sum = 0;
        for (const value of slice) sum += value;
        sliceMean = sum / slice.length;
      }
      const failedNow = tally?.failed ?? 0;
      series.push({
        tSec: sec,
        completed: completedNow - lastTallyCompleted,
        failed: failedNow - failedSoFar,
        avgLatencyMs: sliceMean,
      });
      lastTallyCompleted = completedNow;
      failedSoFar = failedNow;
      lastSampleSec = sec;
    }
    yield elapsed / durationMs;
  }
  engine.stopTally();
  const tally = engine.readTally();
  const finalSnap = engine.snapshot();
  sampleQueues(finalSnap);
  queueSamples++;

  const latencies = tally ? Float64Array.from(tally.latencies).sort() : new Float64Array(0);
  const meanLatencyMs = latencies.length > 0 ? latencies.reduce((acc, value) => acc + value, 0) / latencies.length : 0;

  const offered = tally?.arrived ?? 0;
  const completed = tally?.completed ?? 0;
  const failed = tally?.failed ?? 0;
  const failureReasons: Record<string, number> = {};
  if (tally) {
    for (const [reason, count] of Object.entries(tally.failuresByReason)) {
      if (count > 0) failureReasons[reason] = count;
    }
  }

  // Every per-node number below is the vendor engine's own measurement - no
  // occupancy math or other derivations on the Buildsys side.
  const nodes: NodeSimStats[] = document.nodes.map((node) => {
    const st = finalSnap.nodes[node.id];
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const isCacheKind = kind === "cache" || kind === "cdn";
    const processed = st?.totalCompleted ?? 0;
    const cacheHitRate = isCacheKind ? (st?.hitRate ?? 0) : 0;
    const cfg = node.data.config as Record<string, unknown>;
    const avgQueueDepth = (queueSum.get(node.id) ?? 0) / queueSamples;
    const settledPerSec = (processed + (st?.totalFailed ?? 0)) / durationSec;
    return {
      id: node.id,
      label: node.data.label,
      type: node.data.registryType,
      category: getComponentDefinition(node.data.registryType)?.category ?? "Unknown",
      processed,
      failed: st?.totalFailed ?? 0,
      droppedCacheHits: Math.round(processed * cacheHitRate),
      cacheHitRate,
      utilization: (utilSum.get(node.id) ?? 0) / queueSamples,
      peakUtilization: utilMax.get(node.id) ?? 0,
      queueLimit: st?.queueLimit ?? 0,
      lockWaitMs: lockSum.has(node.id) ? lockSum.get(node.id)! / queueSamples : undefined,
      hottestShardUtilization: hotShardSum.has(node.id) ? hotShardSum.get(node.id)! / queueSamples : undefined,
      avgQueueDepth,
      maxQueueDepth: queueMax.get(node.id) ?? 0,
      avgLatencyMs: engine.meanLatencyOf(node.id),
      avgQueueWaitMs: settledPerSec > 0 ? (avgQueueDepth / settledPerSec) * 1000 : 0,
      p50LatencyMs: st?.p50 ?? 0,
      queueBuffered: st?.queued ?? 0,
      jobsCompleted: kind === "worker" ? processed : 0,
      vectorMemoryBytes:
        kind === "vectordb"
          ? (() => {
              const sizeK = typeof cfg.indexSizeK === "number" ? cfg.indexSizeK : 1000;
              const dims = typeof cfg.vectorDims === "number" ? cfg.vectorDims : 1536;
              const factor = cfg.quantizationTier === "binary" ? 32 : cfg.quantizationTier === "scalar8" ? 4 : 1;
              return (sizeK * 1000 * dims * 4) / factor;
            })()
          : undefined,
      ...(st?.stepTimeMs !== undefined ? { stepTimeMs: st.stepTimeMs } : {}),
      ...(st?.stragglerWaitMs !== undefined ? { stragglerWaitMs: st.stragglerWaitMs } : {}),
      ...(st?.weightSyncOverheadPct !== undefined ? { weightSyncOverheadPct: st.weightSyncOverheadPct } : {}),
      ...(st?.policyStaleness !== undefined ? { policyStaleness: st.policyStaleness } : {}),
      ...(st?.gpuIdleBubblePct !== undefined ? { gpuIdleBubblePct: st.gpuIdleBubblePct } : {}),
      ...(st?.policyVersion !== undefined ? { policyVersion: st.policyVersion } : {}),
      ...(st?.refModelKlMs !== undefined ? { refModelKlMs: st.refModelKlMs } : {}),
      ...(st?.timeoutsPerS !== undefined ? { timeoutsPerS: st.timeoutsPerS } : {}),
      ...(st?.oomsPerS !== undefined ? { oomsPerS: st.oomsPerS } : {}),
      ...(st?.coldStartsPerS !== undefined ? { coldStartsPerS: st.coldStartsPerS } : {}),
      ...(st?.testFailRate !== undefined ? { testFailRate: st.testFailRate } : {}),
    };
  });

  const topReason = Object.entries(failureReasons).sort((a, b) => b[1] - a[1])[0] as [FailureReason, number] | undefined;
  const { node: bottleneck, advice, also } = findBottleneck(nodes, topology, failureReasons);

  const explanations: string[] = [];
  if (advice) explanations.push(advice);
  explanations.push(...also);
  if (topReason) {
    explanations.push(`${REASON_LABELS[topReason[0]] ?? topReason[0]} caused ${topReason[1].toLocaleString()} failures.`);
  }
  // Percentiles are taken over completed requests only. When many fail they
  // describe the survivors (often cache hits), not what users experience.
  if (offered > 0 && failed / offered > 0.01) {
    explanations.push(
      `Latency percentiles cover only completed requests; ${Math.round((failed / offered) * 100)}% failed, so p50/p95/p99 understate what users see.`,
    );
  }
  if ((failureReasons["timeout"] ?? 0) > 0) {
    explanations.push(
      "Timed-out requests have no latency reading. Clients give up at their own timeoutMs (default 1000ms; the global timeout override does not apply to clients) - raise the client's config.timeoutMs to measure how slow the path really is.",
    );
  }
  for (const node of document.nodes) {
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    if (kind !== "cache" && kind !== "cdn") continue;
    const stats = nodes.find((n) => n.id === node.id);
    const snapNode = finalSnap.nodes[node.id];
    if (stats && stats.droppedCacheHits > 0 && snapNode) {
      explanations.push(`${node.data.label} absorbed ${stats.droppedCacheHits.toLocaleString()} requests from downstream (recent hit rate ${Math.round(snapNode.hitRate * 100)}%).`);
      break;
    }
  }

  return {
    summary: {
      offered,
      completed,
      failed,
      inflight: Math.max(0, offered - completed - failed),
      // Tally jobsQueued counts queue-kind accepts only; a stream broker's
      // publishes are acked the same way but tallied as its own completions.
      acceptedAsync:
        (tally?.jobsQueued ?? 0) +
        nodes.reduce((acc, n) => acc + (OUR_TO_THEIRS[n.type] === "streambroker" ? n.processed : 0), 0),
      jobsCompleted: nodes.reduce((acc, n) => acc + n.jobsCompleted, 0),
      retries: 0,
      abandoned: failureReasons["timeout"] ?? 0,
      successRate: completed + failed > 0 ? completed / (completed + failed) : 1,
      meanLatencyMs,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      p99Ms: percentile(latencies, 99),
      failureReasons,
      bottleneckNodeId: bottleneck?.id ?? null,
      bottleneckLabel: bottleneck?.label ?? null,
      explanations,
    },
    nodes,
    series,
    options: {
      trafficRps,
      durationSec,
      seed,
      timeoutMs,
      maxRetries,
      faults,
    },
  };
}

interface Cause {
  node: NodeSimStats;
  count: number;
  advice: string;
}

/**
 * The limiting component and what to change there, worst first. A component
 * is a cause when it refused traffic itself: a gate (token bucket, full
 * connection table, open breaker) refusing with its own reason, or a queue
 * that hit its limit while requests were shed. With no refusals, the busiest
 * component at 50% mean utilisation or more. `also` names the other causes.
 */
function findBottleneck(
  nodes: NodeSimStats[],
  topology: Topology,
  failureReasons: Record<string, number>,
): { node: NodeSimStats | null; advice: string | null; also: string[] } {
  const vendor = new Map(topology.nodes.map((n) => [n.id, n]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const replicasOf = (id: string) => Math.max(1, Math.floor(vendor.get(id)?.config.instances ?? 1));
  const ms = (v: number) => `${Math.round(v).toLocaleString()}ms`;
  // Every write waits lockMs per concurrent writer, so replicas add read
  // slots and more concurrent writers, never write throughput.
  const lockFix = (n: NodeSimStats): string | null => {
    const v = vendor.get(n.id);
    if (v?.kind === "shard") {
      const hot = n.hottestShardUtilization ?? 0;
      if (hot >= 0.85 && hot > 2 * n.utilization) {
        return `One shard carries the load: the busiest runs ${Math.round(hot * 100)}% busy against ${Math.round(n.utilization * 100)}% across all ${Math.max(1, Math.floor(v.config.shardCount ?? 1))}, because keys are skewed (the same skew gives caches their hit rate). More shards do not split a hot key: raise shardCapacity or cache the hot keys in front.`;
      }
      return `Add shards (shardCount now ${Math.max(1, Math.floor(v.config.shardCount ?? 1))}) or raise shardCapacity; a sharded store scales by shard, not by replica.`;
    }
    const lock = n.lockWaitMs ?? 0;
    if (v?.kind !== "db" || lock <= 0.25 * Math.max(1, n.avgLatencyMs)) return null;
    return `Writes wait ~${ms(lock)} each on the write lock (lockMs × concurrent writers), so replicas add read slots but no write throughput (now ${replicasOf(n.id)}): send fewer writes (raise readFraction, cache or batch them) or split the data across a Sharded Store.`;
  };
  const causes: Cause[] = [];

  for (const [reason, total] of Object.entries(failureReasons) as [FailureReason, number][]) {
    const kinds = GATE_KINDS[reason];
    if (!kinds || total <= 0) continue;
    const gate = nodes
      .filter((n) => kinds.includes(vendor.get(n.id)?.kind as NodeKind) && n.failed > 0)
      .sort((a, b) => b.failed - a.failed)[0];
    if (!gate) continue;
    const cfg = vendor.get(gate.id)!.config;
    const count = total.toLocaleString();
    let advice: string;
    switch (reason) {
      case "throttled":
      case "deprioritized":
        advice = `${gate.label} is the bottleneck: its rate limit (rateLimitRps ${cfg.rateLimitRps ?? 0}, burst ${cfg.burst ?? cfg.rateLimitRps ?? 0}) refused ${count} requests. Raise rateLimitRps and burst, or set 0 for no limit; replicas do not add tokens.`;
        break;
      case "conn-refused": {
        const perConn = Math.max(1, Math.floor(cfg.messagesPerConnection ?? 1));
        const holdSec = (cfg.connectionMs ?? 30000) / 1000;
        advice = `${gate.label} is the bottleneck: every connection slot was held, refusing ${count} requests. Open connections settle at rps ÷ ${perConn} message(s) per connection × ${holdSec}s; raise messagesPerConnection, shorten connectionSec, or add replicas for more slots (now ${replicasOf(gate.id)}).`;
        break;
      }
      case "rejected":
        advice = `${gate.label} opened and failed ${count} requests fast. Fix the failing dependency behind it; the breaker is doing its job.`;
        break;
      default:
        advice = `${gate.label} refused ${count} requests (${REASON_LABELS[reason] ?? reason}). Raise its limit or add replicas.`;
    }
    causes.push({ node: gate, count: total, advice });
  }

  if ((failureReasons["shed"] ?? 0) > 0) {
    const saturated = (n: NodeSimStats) => n.queueLimit > 0 && n.maxQueueDepth >= n.queueLimit;
    const downstreamOf = (id: string) =>
      topology.edges
        .filter((e) => e.from === id && !e.control)
        .map((e) => byId.get(e.to))
        .filter((c): c is NodeSimStats => Boolean(c));
    // A full queue is the dependency's fault only when the dependency itself
    // is contended (full, queueing, or nearly always busy). A dependency with
    // headroom that is merely slow ties up the caller's slots: adding
    // dependency replicas would not shorten its calls, so the caller is named.
    const contended = (c: NodeSimStats) =>
      saturated(c) || c.utilization >= 0.85 || c.avgQueueWaitMs > 0.1 * Math.max(1, c.avgLatencyMs);
    const slowestDependency = (n: NodeSimStats) =>
      downstreamOf(n.id)
        .filter((d) => d.avgLatencyMs >= 0.5 * n.avgLatencyMs && d.avgLatencyMs > 0)
        .sort((a, b) => b.avgLatencyMs - a.avgLatencyMs)[0];
    const isQueue = (n: NodeSimStats) => {
      const kind = vendor.get(n.id)?.kind;
      return kind === "queue" || kind === "streambroker";
    };
    // A queue's consumers drain it however idle they look; what matters is
    // whether they in turn wait on a busy dependency.
    const rootOf = (n: NodeSimStats): NodeSimStats => {
      if (isQueue(n)) {
        for (const consumer of downstreamOf(n.id)) {
          const root = walk(consumer);
          if (root !== consumer) return root;
        }
        return n;
      }
      return walk(n);
    };
    const walk = (n: NodeSimStats): NodeSimStats => {
      const seen = new Set([n.id]);
      let at = n;
      for (;;) {
        if (isQueue(at)) return at;
        const next = downstreamOf(at.id)
          .filter((c) => !seen.has(c.id) && contended(c))
          .sort((a, b) => b.utilization - a.utilization)[0];
        if (!next) return at;
        seen.add(next.id);
        at = next;
      }
    };
    const fullAdvice = (n: NodeSimStats) => {
      const v = vendor.get(n.id);
      const full = `${n.label} is the bottleneck: its queue filled (${Math.round(n.maxQueueDepth).toLocaleString()} of ${n.queueLimit.toLocaleString()}, mean ${n.avgQueueDepth.toFixed(1)}) and shed requests.`;
      let fix: string;
      if (v?.kind === "queue" || v?.kind === "streambroker") {
        const consumers = downstreamOf(n.id);
        const names = consumers.map((c) => {
          const dep = slowestDependency(c);
          const waits = dep ? `, ${ms(dep.avgLatencyMs)} of it waiting on ${dep.label} at ${Math.round(dep.utilization * 100)}% busy` : "";
          return `${c.label} (${replicasOf(c.id)} replica${replicasOf(c.id) === 1 ? "" : "s"}, ${ms(c.avgLatencyMs)} per message${waits})`;
        });
        fix = names.length > 0
          ? `Its consumers cannot drain it: ${names.join(", ")}. Add consumer replicas or slots per instance; a consumer holds its slot through every call it makes, so it drains slowly while looking idle.`
          : "Nothing consumes it: connect a worker.";
      } else if (v?.kind === "inference") {
        fix = `Sequences wait for KV-cache room. Add replicas (now ${replicasOf(n.id)}) or raise kvPoolGiB; each replica adds its own pool.`;
      } else {
        const dep = slowestDependency(n);
        const holds = dep
          ? ` Each request holds a slot through ${dep.label} (${ms(dep.avgLatencyMs)} of ${ms(n.avgLatencyMs)}; ${dep.label} is ${Math.round(dep.utilization * 100)}% busy and not queueing, so it has headroom).`
          : "";
        fix = lockFix(n) ?? `Add replicas (now ${replicasOf(n.id)}) or raise its slots per instance.${holds}`;
      }
      return `${full} ${fix}`;
    };
    const byRoot = new Map<string, Cause>();
    for (const n of nodes) {
      if (n.type === "client" || n.failed <= 0 || !saturated(n)) continue;
      const root = rootOf(n);
      const backedUp = `${n.label} backed up behind it (${Math.round(n.maxQueueDepth).toLocaleString()} of ${n.queueLimit.toLocaleString()} queued) and shed requests.`;
      const advice =
        root === n
          ? fullAdvice(root)
          : saturated(root)
            ? `${fullAdvice(root)} ${backedUp}`
            : `${root.label} is the bottleneck: ${n.label} queued behind it (${Math.round(n.maxQueueDepth).toLocaleString()} of ${n.queueLimit.toLocaleString()}) and shed requests while ${root.label} ran at ${Math.round(root.utilization * 100)}% mean utilisation. ${lockFix(root) ?? `Add replicas there (now ${replicasOf(root.id)}) or raise its slots per instance.`}`;
      const prev = byRoot.get(root.id);
      if (!prev || n.failed > prev.count) byRoot.set(root.id, { node: root, count: n.failed, advice });
    }
    causes.push(...byRoot.values());
  }

  causes.sort((a, b) => b.count - a.count);
  if (causes.length > 0) {
    const seen = new Set([causes[0].node.id]);
    const also: string[] = [];
    for (const c of causes.slice(1)) {
      if (seen.has(c.node.id) || also.length >= 2) continue;
      seen.add(c.node.id);
      also.push(c.advice.replace(" is the bottleneck: ", " also limits the run: "));
    }
    return { node: causes[0].node, advice: causes[0].advice, also };
  }

  const busiest = [...nodes]
    .filter((n) => n.type !== "client")
    .sort((a, b) => b.utilization - a.utilization || b.maxQueueDepth - a.maxQueueDepth)[0] ?? null;
  if (!busiest || busiest.utilization < 0.5) return { node: null, advice: null, also: [] };
  const v = vendor.get(busiest.id);
  const util = Math.round(busiest.utilization * 100);
  const queue = busiest.maxQueueDepth > 0
    ? ` with up to ${Math.round(busiest.maxQueueDepth).toLocaleString()} requests queued (mean ${busiest.avgQueueDepth.toFixed(1)}, ~${Math.round(busiest.avgQueueWaitMs).toLocaleString()}ms wait)`
    : "";
  // Nothing refused traffic and nothing is near its ceiling: name the busiest
  // component with its headroom (1 ÷ utilisation, the linear estimate)
  // instead of prescribing a fix the run does not need.
  if (busiest.utilization < 0.85 && busiest.avgQueueWaitMs <= 0.1 * Math.max(1, busiest.avgLatencyMs)) {
    return {
      node: busiest,
      advice: `${busiest.label} is the busiest component at ${util}% mean utilisation. Nothing refused traffic; it has room for about ${(1 / busiest.utilization).toFixed(1)}× this load before it limits the run.`,
      also: [],
    };
  }
  const replicas = replicasOf(busiest.id);
  const fix =
    v?.kind === "inference"
      ? `Add replicas (now ${replicas}) or raise its KV pool / batch size; each replica adds a GPU's worth of sequences.`
      : lockFix(busiest) ?? `Add replicas there (now ${replicas}) or raise its slots per instance.`;
  return { node: busiest, advice: `${busiest.label} is the bottleneck: mean utilisation ${util}%${queue}. ${fix}`, also: [] };
}

export function simulateArchitecture(document: WorkspaceDocument, options: SimulateOptions): SimResult {
  const run = runSimulation(document, options);
  for (;;) {
    const next = run.next();
    if (next.done) return next.value;
  }
}

/**
 * The same run, handing the event loop back every `sliceMs` of wall time so
 * a server stays responsive through a long simulation. `onProgress` gets the
 * share of simulated time done, 0..1.
 */
export async function simulateArchitectureAsync(
  document: WorkspaceDocument,
  options: SimulateOptions,
  onProgress?: (done: number) => void,
  sliceMs = 50,
): Promise<SimResult> {
  const run = runSimulation(document, options);
  let sliceStart = Date.now();
  for (;;) {
    const next = run.next();
    if (next.done) return next.value;
    if (Date.now() - sliceStart >= sliceMs) {
      onProgress?.(next.value);
      await new Promise<void>((resolve) => setImmediate(resolve));
      sliceStart = Date.now();
    }
  }
}

/** Requests a run will offer, for choosing sync or background execution. */
export function estimatedOffered(options: Pick<SimulateOptions, "trafficRps" | "durationSec">): number {
  return options.trafficRps * options.durationSec;
}
