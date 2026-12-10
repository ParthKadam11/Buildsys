import { defaultConfig } from "../../vendor/breakscale/sim/presets";
import type { FaultEvent, NodeConfig, NodeKind, SimNode, Topology } from "../../vendor/breakscale/sim/types";
import type { WorkspaceDocument } from "../domain";
import type { SimFault } from "./engine";

/**
 * The single Archflow-document -> BreakScale-topology mapping, shared by the
 * live canvas (BreakscaleAdapter) and the batch API (lib/sim/engine) so both
 * run the exact same simulation for the same document and settings.
 */

export const OUR_TO_THEIRS: Record<string, NodeKind> = {
  client: "client",
  "api-gateway": "apigateway",
  "load-balancer": "lb",
  server: "service",
  worker: "worker",
  serverless: "lambda",
  database: "db",
  "read-replica": "replica",
  cache: "cache",
  "message-queue": "queue",
  "stream-broker": "streambroker",
  "object-storage": "objectstore",
  cdn: "cdn",
  "rate-limiter": "ratelimiter",
  "circuit-breaker": "breaker",
};

const THEIRS_TO_OURS: Record<string, string> = Object.fromEntries(
  Object.entries(OUR_TO_THEIRS).map(([ours, theirs]) => [theirs, ours]),
);

export function theirKindFor(ourType: string): NodeKind | undefined {
  return OUR_TO_THEIRS[ourType];
}

export function ourTypeForTheirKind(kind: string): string | undefined {
  return THEIRS_TO_OURS[kind];
}

export interface TopologyOptions {
  trafficRps: number;
  timeoutMs?: number;
  retries?: number;
  faults?: SimFault[];
}

/**
 * Kinds whose serviceMs is their own work time; a user latency applies there.
 * Queue/broker are excluded: their serviceMs is the ~1ms enqueue/publish ack
 * cost owned by the vendor behaviour, and queueing delay comes from backlog,
 * not ack time — overriding it serialised the example pipeline at 40/s.
 */
const LATENCY_KINDS = new Set<NodeKind>([
  "apigateway", "lb", "service", "worker", "lambda", "db", "replica",
  "cache", "objectstore", "cdn",
]);

const TRAFFIC_PATTERNS = new Set(["steady", "ramp", "spike", "diurnal", "bursty", "herd"]);

function faultEvents(faults: SimFault[]): FaultEvent[] {
  const events: FaultEvent[] = [];
  for (const fault of faults) {
    const atMs = Math.round(fault.fromSec * 1000);
    const clearMs = Math.round(fault.toSec * 1000);
    if (fault.type === "crash") {
      events.push({ atMs, action: "inject", nodeId: fault.nodeId, kind: "crash" });
    } else if (fault.type === "slow") {
      events.push({ atMs, action: "inject", nodeId: fault.nodeId, kind: "slow", opts: { factor: 5 } });
    } else {
      // "stall" is Archflow's name for a pause: the node stops, work waits
      // and finishes late, exactly the vendor 'pause' fault. The sanitizer
      // drops pause injects without opts.pauseMs, so carry the window length.
      events.push({
        atMs,
        action: "inject",
        nodeId: fault.nodeId,
        kind: "pause",
        opts: { pauseMs: Math.max(1, clearMs - atMs) },
      });
    }
    if (clearMs > atMs) events.push({ atMs: clearMs, action: "clear", nodeId: fault.nodeId });
  }
  return events;
}

export function buildTopology(document: WorkspaceDocument, options: TopologyOptions): Topology {
  const { trafficRps, timeoutMs = 0, retries = 0, faults } = options;
  const clients = document.nodes.filter((n) => n.data.registryType === "client");
  const perClientRps = clients.length > 0 ? trafficRps / clients.length : 0;
  const nodeIds = new Set(document.nodes.map((n) => n.id));

  const nodes: SimNode[] = document.nodes.map((node) => {
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const config = { ...defaultConfig(kind) };
    const cfg = node.data.config as Record<string, unknown>;

    if (node.data.resources.latencyMs > 0 && LATENCY_KINDS.has(kind)) {
      config.serviceMs = node.data.resources.latencyMs;
    }

    // Fleet size: the Resources replica count wins when set above 1, else
    // the Configuration "replicas" field (lb/worker/replica schemas), whose
    // explicit value (including 1) is honored for replicaCount.
    const cfgReplicas = typeof cfg.replicas === "number" && cfg.replicas >= 1 ? Math.round(cfg.replicas) : undefined;
    const chosenReplicas = node.data.resources.replicas > 1 ? node.data.resources.replicas : cfgReplicas;
    if (chosenReplicas !== undefined) {
      if (kind === "replica") config.replicaCount = chosenReplicas;
      else if (chosenReplicas > 1) config.instances = chosenReplicas;
    }

    // Rate limiter: Archflow's config fields are the vendor token-bucket knobs.
    if (kind === "ratelimiter") {
      if (typeof cfg.rateLimitRps === "number" && cfg.rateLimitRps >= 0) config.rateLimitRps = cfg.rateLimitRps;
      if (typeof cfg.burst === "number" && cfg.burst >= 0) config.burst = Math.round(cfg.burst);
    }

    // Circuit breaker: Archflow fields are the vendor knobs in friendlier
    // units (percent / seconds), mapped 1:1.
    if (kind === "breaker") {
      if (typeof cfg.errorThresholdPct === "number" && cfg.errorThresholdPct >= 0 && cfg.errorThresholdPct <= 100) {
        config.errorThreshold = cfg.errorThresholdPct / 100;
      }
      if (typeof cfg.windowSec === "number" && cfg.windowSec > 0) config.windowMs = Math.round(cfg.windowSec * 1000);
      if (typeof cfg.cooldownSec === "number" && cfg.cooldownSec > 0) config.openMs = Math.round(cfg.cooldownSec * 1000);
      if (typeof cfg.halfOpenProbes === "number" && cfg.halfOpenProbes >= 1) config.halfOpenProbes = Math.round(cfg.halfOpenProbes);
    }

    // Cache/CDN: hit rate is the vendor knob (registry defaults match the
    // vendor presets: cache 0.8, CDN 0.92).
    if ((kind === "cache" || kind === "cdn") && typeof cfg.hitRatePct === "number" && cfg.hitRatePct >= 0 && cfg.hitRatePct <= 100) {
      config.hitRate = cfg.hitRatePct / 100;
    }

    if (kind === "client") {
      config.rps = perClientRps;
      if (typeof cfg.traffic === "string" && TRAFFIC_PATTERNS.has(cfg.traffic)) {
        config.traffic = cfg.traffic as NodeConfig["traffic"];
      }
      if (typeof cfg.trafficPeriodS === "number" && cfg.trafficPeriodS > 0) config.trafficPeriodS = cfg.trafficPeriodS;
      if (typeof cfg.burstSize === "number" && cfg.burstSize >= 1) config.burstSize = Math.round(cfg.burstSize);
    }
    if (timeoutMs > 0 && kind !== "client") config.timeoutMs = timeoutMs;
    if (retries > 0 && kind !== "client") config.retries = retries;
    return { id: node.id, kind, label: node.data.label, x: node.position.x, y: node.position.y, config };
  });

  const topology: Topology = {
    nodes,
    edges: document.edges
      .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
      .map((e) => ({ id: e.id, from: e.source, to: e.target, weight: 1 })),
  };
  if (faults && faults.length > 0) topology.faults = faultEvents(faults);
  return topology;
}
