import { Engine } from "../../vendor/sim/sim/engine";
import type { FailureReason } from "../../vendor/sim/sim/types";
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
  /** Vendor snapshot smoothed utilisation at end of run, 0..1+. */
  utilization: number;
  /** Vendor snapshot queue depth at end of run (legacy field name kept for API shape). */
  avgQueueDepth: number;
  /** Vendor snapshot queue depth at end of run (legacy field name kept for API shape). */
  maxQueueDepth: number;
  /** Vendor snapshot per-node p50 latency at end of run. */
  avgLatencyMs: number;
  queueBuffered: number;
  jobsCompleted: number;
  /** Vectordb memory from config: K×1000×dims×4B / tierFactor. */
  vectorMemoryBytes?: number;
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

  engine.startTally();
  let elapsed = 0;
  let lastSampleSec = 0;
  let lastTallyCompleted = 0;
  while (elapsed < durationMs) {
    const step = Math.min(100, durationMs - elapsed);
    engine.advance(step);
    elapsed += step;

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

  // Every per-node number below is the vendor snapshot's own measurement at
  // the end of the run - no sampling, occupancy math, or other derivations
  // on the Buildsys side.
  const nodes: NodeSimStats[] = document.nodes.map((node) => {
    const st = finalSnap.nodes[node.id];
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const isCacheKind = kind === "cache" || kind === "cdn";
    const processed = st?.totalCompleted ?? 0;
    const cacheHitRate = isCacheKind ? (st?.hitRate ?? 0) : 0;
    return {
      id: node.id,
      label: node.data.label,
      type: node.data.registryType,
      category: getComponentDefinition(node.data.registryType)?.category ?? "Unknown",
      processed,
      failed: st?.totalFailed ?? 0,
      droppedCacheHits: Math.round(processed * cacheHitRate),
      cacheHitRate,
      utilization: st?.utilization ?? 0,
      avgQueueDepth: st?.queued ?? 0,
      maxQueueDepth: st?.queued ?? 0,
      avgLatencyMs: st?.p50 ?? 0,
      queueBuffered: st?.queued ?? 0,
      jobsCompleted: kind === "worker" ? processed : 0,
      vectorMemoryBytes:
        kind === "vectordb"
          ? (() => {
              const sizeK = typeof (node.data.config as Record<string, unknown>).indexSizeK === "number"
                ? ((node.data.config as Record<string, unknown>).indexSizeK as number)
                : 1000;
              const dims = typeof (node.data.config as Record<string, unknown>).vectorDims === "number"
                ? ((node.data.config as Record<string, unknown>).vectorDims as number)
                : 1536;
              const tier = (node.data.config as Record<string, unknown>).quantizationTier;
              const factor = tier === "binary" ? 32 : tier === "scalar8" ? 4 : 1;
              return (sizeK * 1000 * dims * 4) / factor;
            })()
          : undefined,
    };
  });

  // Rank by the vendor's own utilisation; ties broken by queue depth.
  const bottleneckNode = [...nodes]
    .filter((n) => n.type !== "client")
    .sort((a, b) => b.utilization - a.utilization || b.queueBuffered - a.queueBuffered)[0] ?? null;
  const bottleneck =
    bottleneckNode && bottleneckNode.utilization >= 0.5 ? bottleneckNode : null;

  const explanations: string[] = [];
  if (bottleneck) {
    explanations.push(
      bottleneck.queueBuffered > 0
        ? `${bottleneck.label} is the bottleneck: utilisation ${Math.round(bottleneck.utilization * 100)}% with ${bottleneck.queueBuffered} requests queued at the end of the run. Adding instances there helps most.`
        : `${bottleneck.label} is the bottleneck: utilisation ${Math.round(bottleneck.utilization * 100)}%. Adding instances there helps most.`,
    );
  }
  const topReason = Object.entries(failureReasons).sort((a, b) => b[1] - a[1])[0];
  if (topReason) {
    explanations.push(`${REASON_LABELS[topReason[0] as FailureReason] ?? topReason[0]} caused ${topReason[1].toLocaleString()} failures.`);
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
