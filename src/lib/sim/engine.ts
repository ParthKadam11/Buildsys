import { Engine } from "../../vendor/breakscale/sim/engine";
import type { FailureReason } from "../../vendor/breakscale/sim/types";
import type { ComponentCategory, WorkspaceDocument } from "../domain";
import { getComponentDefinition } from "../registry";
import { buildTopology, OUR_TO_THEIRS } from "./topology";

/**
 * Batch simulation: the vendored BreakScale engine run headlessly to
 * completion. This replaces Archflow's original hand-rolled engine, whose
 * queueing/cache/async semantics had drifted from the live canvas — batch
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
  droppedCacheHits: number;
  utilization: number;
  avgQueueDepth: number;
  maxQueueDepth: number;
  avgLatencyMs: number;
  queueBuffered: number;
  jobsCompleted: number;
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

function percentile(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export function simulateArchitecture(document: WorkspaceDocument, options: SimulateOptions): SimResult {
  const { trafficRps, durationSec, seed, timeoutMs = 0, maxRetries = 0, faults = [] } = options;

  if (!document.nodes.some((n) => n.data.registryType === "client")) {
    throw new Error("Simulation needs an entry component: add a Client to generate traffic.");
  }
  const estimatedOffered = trafficRps * durationSec;
  if (estimatedOffered > MAX_OFFERED) {
    throw new Error(
      `Run too large: ${Math.round(estimatedOffered).toLocaleString()} offered requests exceeds the ${MAX_OFFERED.toLocaleString()} limit. Reduce traffic or duration.`,
    );
  }

  const topology = buildTopology(document, { trafficRps, timeoutMs, retries: maxRetries, faults });
  const engine = new Engine(topology, seed);

  const durationMs = Math.round(durationSec * 1000);
  const sampleEverySec = durationSec > 120 ? Math.ceil(durationSec / 120) : 1;
  const series: SeriesPoint[] = [];

  interface NodeTrack {
    maxUtil: number;
    maxOwnUtil: number;
    maxQueue: number;
    queueSum: number;
    queueSamples: number;
    lastP50: number;
  }
  const tracks = new Map<string, NodeTrack>();
  for (const node of document.nodes) {
    tracks.set(node.id, { maxUtil: 0, maxOwnUtil: 0, maxQueue: 0, queueSum: 0, queueSamples: 0, lastP50: 0 });
  }
  const slotsById = new Map(
    topology.nodes.map((n) => [
      n.id,
      ((n.config.instances ?? (n.kind === "replica" ? n.config.replicaCount : 1)) || 1) * (n.config.capacity || 1),
    ]),
  );

  engine.startTally();
  let elapsed = 0;
  let lastSampleSec = 0;
  let lastTallyCompleted = 0;
  while (elapsed < durationMs) {
    const step = Math.min(100, durationMs - elapsed);
    engine.advance(step);
    elapsed += step;

    // Sample queue/utilisation every 500ms of sim time (1s on long runs).
    const sampleMs = durationSec > 600 ? 1000 : 500;
    if (elapsed % Math.max(100, sampleMs) === 0 || elapsed === durationMs) {
      const snap = engine.snapshot();
      for (const node of document.nodes) {
        const st = snap.nodes[node.id];
        const track = tracks.get(node.id);
        if (!st || !track) continue;
        // Effective occupancy: vendor utilization counts own work only, so a
        // caller blocked on a slow downstream looks idle while holding slots.
        const waiting = st.waitingOnDownstream ?? 0;
        const occupancy = Math.min(1, st.utilization + waiting / (slotsById.get(node.id) ?? 1));
        track.maxUtil = Math.max(track.maxUtil, occupancy);
        track.maxOwnUtil = Math.max(track.maxOwnUtil, st.utilization);
        track.maxQueue = Math.max(track.maxQueue, st.queued);
        track.queueSum += st.queued;
        track.queueSamples += 1;
        if (st.p50 > 0) track.lastP50 = st.p50;
      }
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
      series.push({
        tSec: sec,
        completed: completedNow - lastTallyCompleted,
        failed: (tally?.failed ?? 0) - (series.length > 0 ? series.reduce((acc, point) => acc + point.failed, 0) : 0),
        avgLatencyMs: sliceMean,
      });
      lastTallyCompleted = completedNow;
      lastSampleSec = sec;
    }
  }
  engine.stopTally();
  const tally = engine.readTally();
  const finalSnap = engine.snapshot();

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

  const nodes: NodeSimStats[] = document.nodes.map((node) => {
    const st = finalSnap.nodes[node.id];
    const track = tracks.get(node.id);
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const isCacheKind = kind === "cache" || kind === "cdn";
    const processed = st?.totalCompleted ?? 0;
    return {
      id: node.id,
      label: node.data.label,
      type: node.data.registryType,
      category: getComponentDefinition(node.data.registryType)?.category ?? "Unknown",
      processed,
      failed: st?.totalFailed ?? 0,
      droppedCacheHits: isCacheKind ? Math.round(processed * (st?.hitRate ?? 0)) : 0,
      utilization: track?.maxUtil ?? st?.utilization ?? 0,
      avgQueueDepth: track && track.queueSamples > 0 ? track.queueSum / track.queueSamples : 0,
      maxQueueDepth: track?.maxQueue ?? 0,
      avgLatencyMs: track?.lastP50 ?? st?.p50 ?? 0,
      queueBuffered: st?.queued ?? 0,
      jobsCompleted: kind === "worker" ? processed : 0,
    };
  });

  // Rank by own-work utilisation: a caller blocked on the real bottleneck
  // also shows full occupancy, but its own work is not the saturated resource.
  const bottleneckNode = [...nodes]
    .filter((n) => n.type !== "client")
    .sort((a, b) => (tracks.get(b.id)?.maxOwnUtil ?? 0) - (tracks.get(a.id)?.maxOwnUtil ?? 0))[0] ?? null;
  const bottleneck =
    bottleneckNode && (tracks.get(bottleneckNode.id)?.maxOwnUtil ?? 0) >= 0.5 ? bottleneckNode : null;

  const explanations: string[] = [];
  if (bottleneck) {
    explanations.push(
      bottleneck.maxQueueDepth > 0
        ? `${bottleneck.label} is the bottleneck: peak utilisation ${Math.round(bottleneck.utilization * 100)}% with a queue up to ${bottleneck.maxQueueDepth}. Adding instances there helps most.`
        : `${bottleneck.label} is the bottleneck: peak utilisation ${Math.round(bottleneck.utilization * 100)}%. Adding instances there helps most.`,
    );
  }
  const topReason = Object.entries(failureReasons).sort((a, b) => b[1] - a[1])[0];
  if (topReason) {
    explanations.push(`${REASON_LABELS[topReason[0] as FailureReason] ?? topReason[0]} caused ${topReason[1].toLocaleString()} failures.`);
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
