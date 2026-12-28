import { behaviourFor } from "../../vendor/sim/sim/behaviour";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { FaultEvent, NodeConfig, NodeKind, SimNode, Topology } from "../../vendor/sim/sim/types";
import type { WorkspaceDocument } from "../domain";
import type { Section } from "../../vendor/sim/sim/annotations";
import type { SimFault } from "./engine";

/**
 * The single Buildsys-document -> the vendored engine-topology mapping, shared by the
 * live canvas (SimAdapter) and the batch API (lib/sim/engine) so both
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
  autoscaler: "autoscaler",
  "region-router": "region",
  "sharded-database": "shard",
  "search-index": "searchindex",
  "time-series-database": "timeseriesdb",
  "graph-database": "graphdb",
  "cold-storage": "coldstorage",
  "vector-database": "vectordb",
  "pub-sub": "pubsub",
  "websocket-gateway": "websocket",
  sidecar: "sidecar",
  "cron-scheduler": "cron",
  bulkhead: "bulkhead",
  "retry-queue": "retryqueue",
  transcoder: "transcoder",
  "edge-compute": "edgecompute",
  "write-behind-cache": "writebehind",
  "load-shedder": "loadshedder",
  observability: "observability",
  evals: "evals",
  guardrails: "guardrail",
  "pii-redaction": "redactor",
  "inference-service": "inference",
  "embedding-model": "embedding",
  retriever: "retriever",
  reranker: "reranker",
  "human-review": "reviewqueue",
  "fine-tuning": "finetune",
  "kv-router": "lb",
  "semantic-cache": "cache",
  "ai-gateway": "apigateway",
  orchestrator: "service",
  "tool-executor": "worker",
  /* Buildsys wave-3: inference */
  "continuous-batcher": "batch",
  "kv-cache-manager": "kvcache",
  "speculative-decoder": "specdecode",
  "prompt-compressor": "compress",
  "model-router": "modelrouter",
  /* Buildsys wave-3: RL */
  "rl-environment": "env",
  agent: "agent",
  "reward-model": "rewardmodel",
  "replay-buffer": "replay",
  "rl-trainer": "rltrainer",
  "multi-agent-env": "menv",
  "vectorized-env": "venv",
  curriculum: "curriculum",
  "self-play-arena": "selfplay",
  "reward-shaper": "rewardshaper",
  /* ---- Buildsys wave-4: RAG pipeline components ------------------- */
  "document-chunker": "chunker",
  "query-decomposer": "decomposer",
  "citation-verifier": "citation",
  "intent-classifier": "intent",
  "recency-filter": "decay",
  "context-guard": "guard",
  "rag-tracer": "ragtrace",
  "sandbox-pool": "sandbox",
};

// First entry wins: several Buildsys types share one vendor kind
// (cache + semantic-cache, lb + kv-router, ...). The canonical type listed
// first in OUR_TO_THEIRS is the reverse mapping, so a lesson's plain cache
// node comes back as "cache", not "semantic-cache".
const THEIRS_TO_OURS: Record<string, string> = {};
for (const [ours, theirs] of Object.entries(OUR_TO_THEIRS)) {
  if (!(theirs in THEIRS_TO_OURS)) THEIRS_TO_OURS[theirs] = ours;
}

export function theirKindFor(ourType: string): NodeKind | undefined {
  return OUR_TO_THEIRS[ourType];
}

export function ourTypeForTheirKind(kind: string): string | undefined {
  return THEIRS_TO_OURS[kind];
}

/** Upstream lesson layouts use a 250×130 pitch; Buildsys's expanded card is 216×224. */
const LESSON_X_STRETCH = 1.12;
const LESSON_Y_STRETCH = 1.9;

/**
 * A vendored-engine topology as an Buildsys document, lossless for the engine:
 * each node keeps its exact vendor config in `config.bsConfig`, which
 * buildTopology applies before the inspector mappings so user edits win.
 */
export function documentFromTopology(t: Topology, name: string): WorkspaceDocument {
  return {
    version: 1,
    name,
    nodes: t.nodes.map((n) => ({
      id: n.id,
      type: "buildsys",
      position: { x: Math.round(n.x * LESSON_X_STRETCH), y: Math.round(n.y * LESSON_Y_STRETCH) },
      ...(n.w ? { width: n.w } : {}),
      ...(n.h ? { height: n.h } : {}),
      data: {
        registryType: THEIRS_TO_OURS[n.kind] ?? "server",
        label: n.label,
        description: "",
        config: { bsConfig: { ...n.config } },
        resources: { capacity: "", latencyMs: 0, replicas: 1 },
      },
    })),
    edges: t.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      type: "buildsys",
      data: {
        protocol: "HTTP",
        ...(e.weight !== 1 ? { weight: e.weight } : {}),
        ...(e.mode && e.mode !== "request" ? { mode: e.mode } : {}),
        ...(e.mode === "batch" ? { batchSize: e.batchSize ?? 16, barrierMode: e.barrierMode ?? "count", ...(e.zeroVarianceDropPct ? { zeroVarianceDropPct: e.zeroVarianceDropPct } : {}) } : {}),
      },
    })),
    // The lesson's scheduled faults ride along so buildTopology can replay
    // them into the engine exactly as the vendored host would.
    ...(t.faults && t.faults.length > 0
      ? { faults: t.faults.map((f) => ({ ...f })) as unknown as WorkspaceDocument["faults"] }
      : {}),
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
  };
}

export interface TopologyOptions {
  trafficRps: number;
  timeoutMs?: number;
  retries?: number;
  faults?: SimFault[];
  /** Rides on the topology like upstream saved designs (shared links replay). */
  seed?: number;
}

/**
 * Kinds whose serviceMs is their own work time; a user latency applies there.
 * Queue/broker are excluded: their serviceMs is the ~1ms enqueue/publish ack
 * cost owned by the vendor behaviour, and queueing delay comes from backlog,
 * not ack time - overriding it serialised the example pipeline at 40/s.
 */
export const LATENCY_KINDS = new Set<NodeKind>([
  "apigateway", "lb", "service", "worker", "lambda", "db", "replica",
  "cache", "objectstore", "cdn",
]);

/**
 * Inspector fields that land on one vendor knob each: [inspector key, vendor
 * key, unit factor, round to integer]. A factor of 0.01 is a percent field
 * stored as a 0..1 fraction; 1000 is a seconds field stored in ms.
 */
type Knob = readonly [ui: string, vendor: keyof NodeConfig, scale: number, integer: boolean];
const KIND_KNOBS: Partial<Record<NodeKind, readonly Knob[]>> = {
  autoscaler: [
    ["targetUtilPct", "targetUtil", 0.01, false],
    ["minCapacity", "minCapacity", 1, true],
    ["maxCapacity", "maxCapacity", 1, true],
    ["warmupMs", "warmupMs", 1, true],
    ["cooldownMs", "cooldownMs", 1, true],
    ["scaleStepSharePct", "scaleStepPct", 0.01, false],
  ],
  region: [
    ["regions", "regions", 1, true],
    ["activeRegion", "activeRegion", 1, true],
    ["failoverMs", "failoverMs", 1, true],
  ],
  shard: [["shardCapacity", "shardCapacity", 1, true]],
  searchindex: [
    ["indexMs", "indexMs", 1, false],
    ["indexLagMs", "indexLagMs", 1, true],
  ],
  timeseriesdb: [
    ["rangeQueryFractionPct", "rangeQueryFraction", 0.01, false],
    ["rangeQueryMs", "rangeQueryMs", 1, false],
  ],
  graphdb: [["traversalDepth", "traversalDepth", 1, true]],
  websocket: [
    ["connectionSec", "connectionMs", 1000, true],
    ["messagesPerConnection", "messagesPerConnection", 1, true],
  ],
  sidecar: [
    ["outlierAfter", "outlierAfter", 1, true],
    ["openSec", "openMs", 1000, true],
  ],
  cron: [
    ["intervalSec", "intervalMs", 1000, true],
    ["batchSize", "batchSize", 1, true],
  ],
  bulkhead: [
    ["bulkheadMax", "bulkheadMax", 1, true],
    ["acquireQueueMax", "acquireQueueMax", 1, true],
    ["acquireTimeoutMs", "acquireTimeoutMs", 1, true],
  ],
  transcoder: [["renditions", "renditions", 1, true]],
  edgecompute: [
    ["edgeSharePct", "edgeShare", 0.01, false],
    ["cpuMsCap", "cpuMsCap", 1, false],
  ],
  writebehind: [["flushDelayMs", "flushDelayMs", 1, true]],
  loadshedder: [
    ["rateLimitRps", "rateLimitRps", 1, false],
    ["burst", "burst", 1, true],
    ["lowPrioritySharePct", "lowPriorityShare", 0.01, false],
    ["priorityReservePct", "priorityReserve", 0.01, false],
  ],
  db: [["flushEveryMs", "flushEveryMs", 1, true]],
  replica: [["flushEveryMs", "flushEveryMs", 1, true]],
};

const UNLIMITED_UNTIL_SET = new Set(["ai-gateway", "load-shedder"]);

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
      // "stall" is Buildsys's name for a pause: the node stops, work waits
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

function carriedRps(node: WorkspaceDocument["nodes"][number]): number | undefined {
  const direct = node.data.config.rps;
  if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) return direct;
  const bs = node.data.config.bsConfig as Record<string, unknown> | undefined;
  const rps = bs?.rps;
  return typeof rps === "number" && Number.isFinite(rps) && rps >= 0 ? rps : undefined;
}

/** True when the engine reads `instances` or `replicaCount` for this kind. */
export function supportsReplicas(kind: NodeKind): boolean {
  return kind === "replica" || behaviourFor(kind).scaleField === "instances";
}

/** Sum of the rates lesson-installed clients carry; 0 when none carries one. */
export function carriedClientLoad(document: WorkspaceDocument): number {
  return document.nodes
    .filter((n) => n.data.registryType === "client")
    .reduce((sum, n) => sum + (carriedRps(n) ?? 0), 0);
}

/**
 * The offered load is a total across clients. A carried lesson rate is the
 * client's share of it (its traffic mix), so the load control scales every
 * client; clients without one take the mean carried share, or an equal split
 * when none carries a rate. At the carried total each client runs exactly at
 * its carried rate.
 */
function splitClientLoad(clients: WorkspaceDocument["nodes"], trafficRps: number): Map<string, number> {
  const out = new Map<string, number>();
  if (clients.length === 0) return out;
  const carried = clients.map(carriedRps);
  const known = carried.filter((r): r is number => r !== undefined);
  const fallback = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const weights = carried.map((r) => r ?? fallback);
  const total = weights.reduce((a, b) => a + b, 0);
  clients.forEach((c, i) => {
    let rps: number;
    if (known.length === clients.length && trafficRps === total) rps = weights[i];
    else if (total > 0) rps = (trafficRps * weights[i]) / total;
    else rps = trafficRps / clients.length;
    out.set(c.id, rps);
  });
  return out;
}

/**
 * A KV Cache Manager left at one replica tracks the inference fleet it is
 * wired to: the models it feeds, or the ones beside it under the same caller.
 * Its pool is one GPU's, so N model replicas mean N pools.
 */
function inheritKvFleet(topology: Topology): void {
  const byId = new Map(topology.nodes.map((n) => [n.id, n]));
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  for (const e of topology.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    into.set(e.to, [...(into.get(e.to) ?? []), e.from]);
  }
  for (const kv of topology.nodes) {
    if (kv.kind !== "kvcache" || (kv.config.instances ?? 1) > 1) continue;
    const fleet = new Set(out.get(kv.id) ?? []);
    for (const parent of into.get(kv.id) ?? []) for (const sib of out.get(parent) ?? []) fleet.add(sib);
    let replicas = 0;
    for (const id of fleet) {
      const n = byId.get(id);
      if (n?.kind === "inference") replicas += Math.max(1, Math.floor(n.config.instances ?? 1));
    }
    if (replicas > 1) kv.config.instances = replicas;
  }
}

/** Padding around the outermost member card. */
export const GROUP_PAD = 28;
/** Room above the frame for the label plate. */
export const GROUP_LABEL_GAP = 18;
/**
 * Open metrics drawer (120) plus the chip row (28). Matches the canvas hit
 * box so an extended card stays inside its group.
 */
export const GROUP_DRAWER_H = 148;

export type GroupMemberSize = { width: number; height: number };

function finite(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function defaultMemberSize(node: WorkspaceDocument["nodes"][number]): GroupMemberSize {
  const width = typeof node.width === "number" && Number.isFinite(node.width)
    ? Math.min(420, Math.max(192, Math.round(node.width)))
    : 216;
  const body = typeof node.height === "number" && Number.isFinite(node.height)
    ? Math.min(280, Math.max(88, Math.round(node.height)))
    : 104;
  return { width, height: body + GROUP_DRAWER_H };
}

/** Content bounds of a group's members, including padding and the open drawer. */
export function groupContentBounds(
  document: WorkspaceDocument,
  nodeIds: readonly string[],
  sizeOf: (node: WorkspaceDocument["nodes"][number]) => GroupMemberSize = defaultMemberSize,
): { x: number; y: number; width: number; height: number } | null {
  const byId = new Map(document.nodes.map((n) => [n.id, n]));
  const members = nodeIds.map((id) => byId.get(id)).filter((n): n is NonNullable<typeof n> => Boolean(n));
  if (members.length === 0) return null;
  const left = Math.min(...members.map((n) => n.position.x)) - GROUP_PAD;
  const top = Math.min(...members.map((n) => n.position.y)) - GROUP_PAD - GROUP_LABEL_GAP;
  const right = Math.max(...members.map((n) => n.position.x + sizeOf(n).width)) + GROUP_PAD;
  const bottom = Math.max(...members.map((n) => n.position.y + sizeOf(n).height)) + GROUP_PAD;
  return {
    x: left,
    y: top,
    width: Math.max(80, right - left),
    height: Math.max(80, bottom - top),
  };
}

/** Keep a resized frame large enough that every member stays fully inside. */
export function clampGroupFrame(
  document: WorkspaceDocument,
  nodeIds: readonly string[],
  frame: { x: number; y: number; width: number; height: number },
  sizeOf?: (node: WorkspaceDocument["nodes"][number]) => GroupMemberSize,
): { x: number; y: number; width: number; height: number } {
  const content = groupContentBounds(document, nodeIds, sizeOf);
  if (!content) return frame;
  const x = Math.min(frame.x, content.x);
  const y = Math.min(frame.y, content.y);
  const right = Math.max(frame.x + frame.width, content.x + content.width);
  const bottom = Math.max(frame.y + frame.height, content.y + content.height);
  return { x, y, width: right - x, height: bottom - y };
}

/** Bounding boxes for named groups, drawn as canvas sections. */
export function sectionsForGroups(
  document: WorkspaceDocument,
  sizeOf: (node: WorkspaceDocument["nodes"][number]) => GroupMemberSize = defaultMemberSize,
): Section[] {
  const sections: Section[] = [];
  for (const group of document.groups ?? []) {
    const content = groupContentBounds(document, group.nodeIds, sizeOf);
    if (!content) continue;
    const framed = finite(group.x) && finite(group.y) && finite(group.width) && finite(group.height)
      ? clampGroupFrame(document, group.nodeIds, { x: group.x, y: group.y, width: group.width, height: group.height }, sizeOf)
      : content;
    sections.push({
      id: group.id,
      kind: "section",
      label: group.label,
      x: framed.x,
      y: framed.y,
      width: framed.width,
      height: framed.height,
      tone: sections.length % 6,
      nodeIds: group.nodeIds,
    });
  }
  return sections;
}

export function buildTopology(document: WorkspaceDocument, options: TopologyOptions): Topology {
  const { trafficRps, timeoutMs = 0, retries = 0, faults, seed } = options;
  const clients = document.nodes.filter((n) => n.data.registryType === "client");
  const clientRps = splitClientLoad(clients, trafficRps);
  const nodeIds = new Set(document.nodes.map((n) => n.id));

  const nodes: SimNode[] = document.nodes.map((node) => {
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const config = { ...defaultConfig(kind) };
    // The vendor's 300 rps bucket belongs to the teaching API gateway and
    // shedder presets; an AI Gateway or Load Shedder saved without a rate
    // has no limit, as its inspector shows.
    if (UNLIMITED_UNTIL_SET.has(node.data.registryType)) {
      config.rateLimitRps = 0;
      config.burst = 0;
      if (node.data.registryType === "ai-gateway") {
        config.abuseBlockAbovePct = 100;
        config.abuseChallengeAbovePct = 100;
      }
    }
    // A placed Model Router classes requests by its easy share unless told to
    // follow edge weights; equal weights otherwise ignored the threshold.
    if (node.data.registryType === "model-router") config.routeBy = "difficultyRoll";
    const cfg = node.data.config as Record<string, unknown>;
    // Carried vendor config (lesson-installed nodes): applied FIRST so every
    // inspector mapping below wins over it. It previously applied last,
    // which silently stomped inspector edits on lesson nodes.
    const bs = (cfg.bsConfig && typeof cfg.bsConfig === "object" ? cfg.bsConfig : {}) as Record<string, unknown>;
    Object.assign(config, bs);
    // After bsConfig: a carried vendor blob can omit prefixAware and would
    // otherwise wipe the KV-router default.
    if (node.data.registryType === "kv-router" && cfg.prefixAware !== false) config.prefixAware = true;
    if (cfg.prefixAware === true || cfg.prefixAware === false) config.prefixAware = cfg.prefixAware;
    if (typeof cfg.prefixResidencyTtlSec === "number" && cfg.prefixResidencyTtlSec >= 0) {
      config.prefixResidencyTtlSec = cfg.prefixResidencyTtlSec;
    }

    // Direct vendor knobs from the inspector (upstream FIELDS_BY_KIND sets).
    // Applied before the Resources latency override below, which wins for
    // kinds where latencyMs is a user-facing service-time knob; cfg.serviceMs
    // is the ack-cost knob for queue/broker kinds.
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    if (num(cfg.capacity) !== undefined) config.capacity = Math.max(1, Math.round(num(cfg.capacity)!));
    if (num(cfg.serviceMs) !== undefined) config.serviceMs = Math.max(0, num(cfg.serviceMs)!);
    if (num(cfg.serviceCv) !== undefined) config.serviceCv = Math.min(5, Math.max(0, num(cfg.serviceCv)!));
    if (num(cfg.queueLimit) !== undefined) config.queueLimit = Math.max(0, Math.round(num(cfg.queueLimit)!));
    if (num(cfg.errorRatePct) !== undefined) config.errorRate = clamp01(num(cfg.errorRatePct)! / 100);
    if (num(cfg.lockMs) !== undefined) config.lockMs = Math.max(0, num(cfg.lockMs)!);
    if (num(cfg.readFractionPct) !== undefined) config.readFraction = clamp01(num(cfg.readFractionPct)! / 100);
    if (num(cfg.replicationLagMs) !== undefined) config.replicationLagMs = Math.max(0, Math.round(num(cfg.replicationLagMs)!));
    if (num(cfg.prefixRps) !== undefined) config.prefixRps = Math.max(1, Math.round(num(cfg.prefixRps)!));
    if (num(cfg.coldStartMs) !== undefined) config.coldStartMs = Math.max(0, Math.round(num(cfg.coldStartMs)!));
    if (num(cfg.keepWarmMs) !== undefined) config.keepWarmMs = Math.max(0, Math.round(num(cfg.keepWarmMs)!));
    if (num(cfg.maxConcurrency) !== undefined) config.maxConcurrency = Math.max(1, Math.round(num(cfg.maxConcurrency)!));
    if (num(cfg.partitions) !== undefined) config.partitions = Math.max(1, Math.round(num(cfg.partitions)!));
    if (kind === "shard") {
      const shards = num(cfg.shardCount) ?? num(cfg.partitions);
      if (shards !== undefined) config.shardCount = Math.max(1, Math.round(shards));
      if (num(cfg.hotKeyPct) !== undefined) config.hotKeyFraction = clamp01(num(cfg.hotKeyPct)! / 100);
      else if (num(cfg.hotKeyFraction) !== undefined) config.hotKeyFraction = clamp01(num(cfg.hotKeyFraction)!);
    }
    if (num(cfg.authFailRatePct) !== undefined) config.authFailRate = clamp01(num(cfg.authFailRatePct)! / 100);
    if (num(cfg.keySkew) !== undefined) config.keySkew = Math.min(2, Math.max(0, num(cfg.keySkew)!));
    if (num(cfg.herdSize) !== undefined) config.herdSize = Math.max(0, Math.round(num(cfg.herdSize)!));
    if (num(cfg.herdSpreadMs) !== undefined) config.herdSpreadMs = Math.max(0, Math.round(num(cfg.herdSpreadMs)!));
    for (const [ui, vendor, scale, integer] of KIND_KNOBS[kind] ?? []) {
      const v = num(cfg[ui]);
      if (v === undefined) continue;
      const scaled = Math.max(0, scale === 0.01 ? v / 100 : v * scale);
      (config as unknown as Record<string, number>)[vendor] = scale === 0.01 ? clamp01(scaled) : integer ? Math.round(scaled) : scaled;
    }
    if (kind === "bulkhead" && (cfg.bulkheadMode === "reject" || cfg.bulkheadMode === "wait")) config.bulkheadMode = cfg.bulkheadMode;
    if (kind === "replica" && typeof cfg.freshReads === "boolean") config.freshReads = cfg.freshReads ? 1 : 0;
    if (kind === "menv" && (cfg.resetPolicy === "auto" || cfg.resetPolicy === "reject")) config.resetPolicy = cfg.resetPolicy;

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

    // Rate limiter: Buildsys's config fields are the vendor token-bucket knobs.
    if (kind === "ratelimiter") {
      if (typeof cfg.rateLimitRps === "number" && cfg.rateLimitRps >= 0) config.rateLimitRps = cfg.rateLimitRps;
      if (typeof cfg.burst === "number" && cfg.burst >= 0) config.burst = Math.round(cfg.burst);
    }

    // Circuit breaker: Buildsys fields are the vendor knobs in friendlier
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
    // vendor presets: cache 0.8, CDN 0.92). cacheKeys >= 1 switches to the
    // vendor keyed model (measured hit rate from traffic + TTL expiry);
    // 0/absent keeps the probabilistic model.
    if (kind === "cache" || kind === "cdn") {
      if (typeof cfg.hitRatePct === "number" && cfg.hitRatePct >= 0 && cfg.hitRatePct <= 100) {
        config.hitRate = cfg.hitRatePct / 100;
      }
      if (typeof cfg.cacheKeys === "number") {
        // An explicit 0 clears a carried value back to the probabilistic model.
        const keys = Math.round(cfg.cacheKeys);
        config.cacheKeys = keys >= 1 ? Math.min(64, keys) : 0;
      }
      if (cfg.lookupMode === "answer" || cfg.lookupMode === "context") config.lookupMode = cfg.lookupMode;
      if (typeof cfg.cacheTtlSec === "number" && cfg.cacheTtlSec >= 0) {
        config.cacheTtlMs = Math.min(60000, Math.round(cfg.cacheTtlSec * 1000));
      }
    }

    // API gateway token bucket + auth (vendor apigateway knobs).
    if (kind === "apigateway") {
      if (typeof cfg.rateLimitRps === "number" && cfg.rateLimitRps >= 0) config.rateLimitRps = cfg.rateLimitRps;
      if (typeof cfg.burst === "number" && cfg.burst >= 0) config.burst = Math.round(cfg.burst);
      if (typeof cfg.authFailRatePct === "number") config.authFailRate = clamp01(cfg.authFailRatePct / 100);
      if (typeof cfg.budgetUsdPerWindow === "number") config.budgetUsdPerWindow = cfg.budgetUsdPerWindow;
      if (typeof cfg.budgetWindowSec === "number") config.budgetWindowSec = cfg.budgetWindowSec;
      if (typeof cfg.flushIntervalSec === "number") config.flushIntervalSec = cfg.flushIntervalSec;
      if (typeof cfg.requestCostUsd === "number") config.requestCostUsd = cfg.requestCostUsd;
      if (typeof cfg.abuseBlockAbovePct === "number") config.abuseBlockAbovePct = cfg.abuseBlockAbovePct;
      if (typeof cfg.abuseChallengeAbovePct === "number") config.abuseChallengeAbovePct = cfg.abuseChallengeAbovePct;
      if (typeof cfg.challengeMs === "number") config.challengeMs = cfg.challengeMs;
    }

    if (kind === "observability") {
      if (typeof cfg.sampleRatePct === "number") config.sampleRate = clamp01(cfg.sampleRatePct / 100);
      if (typeof cfg.overheadMs === "number" && cfg.overheadMs >= 0) config.overheadMs = cfg.overheadMs;
    }
    if (kind === "finetune") {
      if (typeof cfg.trainingTokens === "number") config.trainingTokens = cfg.trainingTokens;
      if (typeof cfg.epochs === "number") config.epochs = cfg.epochs;
      if (typeof cfg.tokPerSecPerGpu === "number") config.tokPerSecPerGpu = cfg.tokPerSecPerGpu;
      if (typeof cfg.pricePer1M === "number") config.pricePer1M = cfg.pricePer1M;
      if (typeof cfg.checkpointEveryFrac === "number") config.checkpointEveryFrac = cfg.checkpointEveryFrac;
      if (typeof cfg.inferencePremiumPct === "number" && cfg.inferencePremiumPct >= 0) config.inferencePremiumPct = cfg.inferencePremiumPct;
      const tokens = config.trainingTokens ?? 10_000_000;
      const epochs = config.epochs ?? 3;
      const rate = Math.max(1, config.tokPerSecPerGpu ?? 20000);
      const slots = Math.max(1, (config.capacity ?? 2) * Math.max(1, config.instances ?? 1));
      config.serviceMs = (tokens * epochs) / (rate * slots) * 1000;
      config.serviceCv = 0;
    }
    if (kind === "reviewqueue") {
      const reviewSec = typeof cfg.reviewSec === "number" ? cfg.reviewSec : (config.reviewSec ?? 120);
      const escalate = typeof cfg.escalateAfterSec === "number" ? cfg.escalateAfterSec : (config.escalateAfterSec ?? 0);
      config.reviewSec = reviewSec;
      config.escalateAfterSec = escalate;
      if (typeof cfg.accuracyPct === "number") config.accuracyPct = cfg.accuracyPct;
      // Review time is added per item by the behaviour once its queue wait is known.
      config.serviceMs = 0;
      config.serviceCv = 0;
    }
    if (kind === "reranker") {
      if (typeof cfg.candidates === "number") config.candidates = cfg.candidates;
      if (typeof cfg.keepTopK === "number") config.keepTopK = cfg.keepTopK;
      if (typeof cfg.tokensPerPair === "number") config.tokensPerPair = cfg.tokensPerPair;
      if (typeof cfg.msPerToken === "number") config.msPerToken = cfg.msPerToken;
      if (typeof cfg.pricePer1M === "number") config.pricePer1M = cfg.pricePer1M;
      if (typeof cfg.inputFailurePct === "number") config.inputFailurePct = cfg.inputFailurePct;
      if (typeof cfg.rerankFactor === "number") config.rerankFactor = cfg.rerankFactor;
    }
    if (kind === "retriever") {
      if (cfg.retrieverMode === "dense" || cfg.retrieverMode === "hybrid") config.retrieverMode = cfg.retrieverMode;
      if (typeof cfg.contextualEmbeddings === "boolean") config.contextualEmbeddings = cfg.contextualEmbeddings;
      if (typeof cfg.baseFailurePct === "number") config.baseFailurePct = cfg.baseFailurePct;
      if (typeof cfg.denseQueryMs === "number") config.denseQueryMs = cfg.denseQueryMs;
      if (typeof cfg.bm25QueryMs === "number") config.bm25QueryMs = cfg.bm25QueryMs;
      if (typeof cfg.fusionMs === "number") config.fusionMs = cfg.fusionMs;
    }
    if (kind === "vectordb") {
      if (typeof cfg.indexSizeK === "number") config.indexSizeK = Math.min(100000, Math.max(1, cfg.indexSizeK));
      if (typeof cfg.recallTargetPct === "number") config.recallTarget = Math.min(0.99, Math.max(0.5, cfg.recallTargetPct / 100));
      if (typeof cfg.vectorDims === "number") config.vectorDims = cfg.vectorDims;
      if (cfg.quantizationTier === "float32" || cfg.quantizationTier === "scalar8" || cfg.quantizationTier === "binary") {
        config.quantizationTier = cfg.quantizationTier;
      }
    }
    if (kind === "embedding") {
      if (typeof cfg.tokensPerRequest === "number") config.tokensPerRequest = cfg.tokensPerRequest;
      if (typeof cfg.msPerToken === "number") config.msPerToken = cfg.msPerToken;
      if (typeof cfg.dims === "number") config.dims = cfg.dims;
      if (typeof cfg.pricePer1M === "number") config.pricePer1M = cfg.pricePer1M;
    }
    if (kind === "inference") {
      if (cfg.inferenceMode === "hosted" || cfg.inferenceMode === "selfHosted") config.inferenceMode = cfg.inferenceMode;
      if (cfg.modelCard === "llama31-8b" || cfg.modelCard === "llama31-70b" || cfg.modelCard === "llama2-7b") config.modelCard = cfg.modelCard;
      if (cfg.precision === "fp16" || cfg.precision === "fp8" || cfg.precision === "int4") config.precision = cfg.precision;
      if (cfg.gpuTier === "a100" || cfg.gpuTier === "h100") config.gpuTier = cfg.gpuTier;
      if (typeof cfg.promptTokens === "number") config.promptTokens = cfg.promptTokens;
      if (typeof cfg.outputTokens === "number") config.outputTokens = cfg.outputTokens;
      if (typeof cfg.kvPoolGiB === "number") config.kvPoolGiB = cfg.kvPoolGiB;
      if (typeof cfg.maxBatchSeqs === "number") config.maxBatchSeqs = cfg.maxBatchSeqs;
      if (typeof cfg.mfuPct === "number") config.mfuPct = cfg.mfuPct;
      if (cfg.speculativeDraft === "off" || cfg.speculativeDraft === "1b" || cfg.speculativeDraft === "3b" || cfg.speculativeDraft === "8b") {
        config.speculativeDraft = cfg.speculativeDraft;
      } else if (cfg.speculativeDraft === "on" || cfg.speculativeDraft === true) {
        // "on" used to be stored and then ignored, so drafting never started.
        config.speculativeDraft = "1b";
      }
      if (typeof cfg.hostedLatencyMs === "number") config.hostedLatencyMs = cfg.hostedLatencyMs;
      if (typeof cfg.inputPricePer1M === "number") config.inputPricePer1M = cfg.inputPricePer1M;
      if (typeof cfg.outputPricePer1M === "number") config.outputPricePer1M = cfg.outputPricePer1M;
      if (typeof cfg.gpuHourUsd === "number") config.gpuHourUsd = cfg.gpuHourUsd;
      if (typeof cfg.promptVersion === "string") config.promptVersion = cfg.promptVersion;
      if (typeof cfg.promptCacheTtlSec === "number") config.promptCacheTtlSec = cfg.promptCacheTtlSec;
      if (typeof cfg.promptFetchMs === "number") config.promptFetchMs = cfg.promptFetchMs;
      if (typeof cfg.modelVersionPin === "string") config.modelVersionPin = cfg.modelVersionPin;
      if (typeof cfg.streamOutput === "boolean") config.streamOutput = cfg.streamOutput;
      if (cfg.pricingMode === "interactive" || cfg.pricingMode === "batch") config.pricingMode = cfg.pricingMode;
      if (typeof cfg.deadlineHours === "number") config.deadlineHours = cfg.deadlineHours;
      if (typeof cfg.enforceSchema === "boolean") config.enforceSchema = cfg.enforceSchema;
      if (typeof cfg.prefixCacheHitPct === "number") config.prefixCacheHitPct = cfg.prefixCacheHitPct;
      if (typeof cfg.cacheTtlSec === "number") config.cacheTtlSec = cfg.cacheTtlSec;
      if (typeof cfg.cacheReadMultiplier === "number") config.cacheReadMultiplier = cfg.cacheReadMultiplier;
      if (typeof cfg.cacheWriteMultiplier === "number") config.cacheWriteMultiplier = cfg.cacheWriteMultiplier;
      if (typeof cfg.minCacheableTokens === "number") config.minCacheableTokens = cfg.minCacheableTokens;
      if (cfg.stepScheduler === "formula" || cfg.stepScheduler === "steps") config.stepScheduler = cfg.stepScheduler;
      if (typeof cfg.chunkedPrefillTokens === "number") config.chunkedPrefillTokens = cfg.chunkedPrefillTokens;
      if (typeof cfg.fanoutCount === "number") config.fanoutCount = cfg.fanoutCount;
      if (typeof cfg.selfRag === "boolean") config.selfRag = cfg.selfRag;
      if (typeof cfg.selfRagMs === "number") config.selfRagMs = cfg.selfRagMs;
      if (typeof cfg.selfRagThreshold === "number") config.selfRagThreshold = cfg.selfRagThreshold;
      if (typeof cfg.selfRagTopK === "number") config.selfRagTopK = cfg.selfRagTopK;
      if (cfg.phase === "colocated" || cfg.phase === "prefill" || cfg.phase === "decode") config.phase = cfg.phase;
      if (cfg.gpusPerReplica === 1 || cfg.gpusPerReplica === 2 || cfg.gpusPerReplica === 4 || cfg.gpusPerReplica === 8) config.gpusPerReplica = cfg.gpusPerReplica;
      if (typeof cfg.interconnectGBs === "number") config.interconnectGBs = cfg.interconnectGBs;
      if (typeof cfg.imageCount === "number") config.imageCount = cfg.imageCount;
      if (typeof cfg.imageWidthPx === "number") config.imageWidthPx = cfg.imageWidthPx;
      if (typeof cfg.imageHeightPx === "number") config.imageHeightPx = cfg.imageHeightPx;
      if (typeof cfg.audioSecPerReq === "number") config.audioSecPerReq = cfg.audioSecPerReq;
      if (typeof cfg.charsPerReq === "number") config.charsPerReq = cfg.charsPerReq;
      if (typeof cfg.sttUsdPerMin === "number") config.sttUsdPerMin = cfg.sttUsdPerMin;
      if (typeof cfg.ttsUsdPer1MChars === "number") config.ttsUsdPer1MChars = cfg.ttsUsdPer1MChars;
      if (typeof cfg.sttMsPerSec === "number") config.sttMsPerSec = cfg.sttMsPerSec;
      if (typeof cfg.ttsMsPerChar === "number") config.ttsMsPerChar = cfg.ttsMsPerChar;
      if (typeof cfg.rolloutsPerPrompt === "number") config.rolloutsPerPrompt = Math.max(1, Math.min(16, Math.round(cfg.rolloutsPerPrompt)));
      if (cfg.outputTokenTail === "normal" || cfg.outputTokenTail === "heavy") config.outputTokenTail = cfg.outputTokenTail;
      if (typeof cfg.maxStalenessSteps === "number" && cfg.maxStalenessSteps >= 0) config.maxStalenessSteps = Math.round(cfg.maxStalenessSteps);
      if (config.inferenceMode === "hosted") config.serviceMs = Math.max(0, config.hostedLatencyMs ?? 800);
      else config.serviceMs = 0;
    }
    if (kind === "redactor") {
      if (typeof cfg.entitiesPerRequest === "number") config.entitiesPerRequest = cfg.entitiesPerRequest;
      if (typeof cfg.detectionRecallPct === "number") config.detectionRecall = clamp01(cfg.detectionRecallPct / 100);
      if (typeof cfg.overRedactPct === "number") config.overRedact = clamp01(cfg.overRedactPct / 100);
      if (typeof cfg.tokensApprox === "number") config.tokensApprox = cfg.tokensApprox;
      if (typeof cfg.msPerToken === "number") config.msPerToken = cfg.msPerToken;
      if (cfg.vaultEnabled === "on" || cfg.vaultEnabled === true) config.vaultEnabled = true;
      if (cfg.vaultEnabled === "off" || cfg.vaultEnabled === false) config.vaultEnabled = false;
    }
    if (kind === "guardrail") {
      if (typeof cfg.attackSharePct === "number") config.attackShare = clamp01(cfg.attackSharePct / 100);
      if (typeof cfg.detectionPct === "number") config.detection = clamp01(cfg.detectionPct / 100);
      if (typeof cfg.falsePositivePct === "number") config.falsePositive = clamp01(cfg.falsePositivePct / 100);
    }
    if (kind === "evals") {
      if (typeof cfg.sampleRatePct === "number") config.sampleRate = clamp01(cfg.sampleRatePct / 100);
      if (typeof cfg.tokensPerEval === "number" && cfg.tokensPerEval >= 0) config.tokensPerEval = cfg.tokensPerEval;
      if (typeof cfg.judgeMsPerEval === "number" && cfg.judgeMsPerEval >= 0) config.judgeMsPerEval = cfg.judgeMsPerEval;
      if (typeof cfg.judgePricePer1M === "number" && cfg.judgePricePer1M >= 0) config.judgePricePer1M = cfg.judgePricePer1M;
      if (cfg.evalMode === "inline" || cfg.evalMode === "deferred") config.evalMode = cfg.evalMode;
      if (typeof cfg.driftScore === "number") config.driftScore = cfg.driftScore;
    }

    /* Buildsys wave-3: inference */
    if (kind === "batch") {
      if (typeof cfg.maxBatchSize === "number" && cfg.maxBatchSize >= 1) config.maxBatchSize = Math.round(cfg.maxBatchSize);
      if (typeof cfg.maxWaitMs === "number" && cfg.maxWaitMs >= 0) config.maxWaitMs = cfg.maxWaitMs;
      if (typeof cfg.minBatchSize === "number" && cfg.minBatchSize >= 1) config.minBatchSize = Math.round(cfg.minBatchSize);
      if (typeof cfg.formMs === "number" && cfg.formMs >= 0) config.formMs = cfg.formMs;
    }
    if (kind === "kvcache") {
      if (typeof cfg.poolGiB === "number" && cfg.poolGiB > 0) config.poolGiB = cfg.poolGiB;
      if (typeof cfg.blockTokens === "number" && cfg.blockTokens >= 1) config.blockTokens = Math.round(cfg.blockTokens);
      if (cfg.evictionPolicy === "lru" || cfg.evictionPolicy === "fifo") config.evictionPolicy = cfg.evictionPolicy;
      if (typeof cfg.prefixResidencyTtlSec === "number" && cfg.prefixResidencyTtlSec >= 0) config.prefixResidencyTtlSec = cfg.prefixResidencyTtlSec;
      if (typeof cfg.maxBlocks === "number" && cfg.maxBlocks >= 0) config.maxBlocks = Math.round(cfg.maxBlocks);
      if (cfg.modelCard === "llama31-8b" || cfg.modelCard === "llama31-70b" || cfg.modelCard === "llama2-7b") config.modelCard = cfg.modelCard;
      if (typeof cfg.promptTokens === "number" && cfg.promptTokens >= 0) config.promptTokens = Math.round(cfg.promptTokens);
      if (typeof cfg.outputTokens === "number" && cfg.outputTokens >= 0) config.outputTokens = Math.round(cfg.outputTokens);
    }
    if (kind === "specdecode") {
      if (typeof cfg.draftTokensPerStep === "number" && cfg.draftTokensPerStep >= 1) config.draftTokensPerStep = Math.round(cfg.draftTokensPerStep);
      if (typeof cfg.acceptanceRatePct === "number") config.acceptanceRatePct = Math.max(0, Math.min(100, cfg.acceptanceRatePct));
      if (typeof cfg.draftLatencyMs === "number" && cfg.draftLatencyMs >= 0) config.draftLatencyMs = cfg.draftLatencyMs;
      if (typeof cfg.targetLatencyMs === "number" && cfg.targetLatencyMs >= 0) config.targetLatencyMs = cfg.targetLatencyMs;
      if (typeof cfg.rollbackCostMs === "number" && cfg.rollbackCostMs >= 0) config.rollbackCostMs = cfg.rollbackCostMs;
    }
    if (kind === "compress") {
      if (typeof cfg.compressionRatio === "number" && cfg.compressionRatio > 0 && cfg.compressionRatio <= 1) config.compressionRatio = cfg.compressionRatio;
      if (typeof cfg.compressMsPerTok === "number" && cfg.compressMsPerTok >= 0) config.compressMsPerTok = cfg.compressMsPerTok;
      if (typeof cfg.minPromptTokens === "number" && cfg.minPromptTokens >= 0) config.minPromptTokens = Math.round(cfg.minPromptTokens);
      if (typeof cfg.promptTokens === "number" && cfg.promptTokens >= 0) config.promptTokens = Math.round(cfg.promptTokens);
    }
    if (kind === "modelrouter") {
      if (typeof cfg.easyThresholdPct === "number") config.easyThresholdPct = Math.max(0, Math.min(100, cfg.easyThresholdPct));
      if (cfg.routeBy === "weight" || cfg.routeBy === "difficultyRoll") config.routeBy = cfg.routeBy;
    }

    /* Buildsys wave-3: RL */
    if (kind === "env") {
      if (typeof cfg.stepMs === "number" && cfg.stepMs >= 0) config.stepMs = cfg.stepMs;
      if (typeof cfg.maxEpisodeSteps === "number" && cfg.maxEpisodeSteps >= 1) config.maxEpisodeSteps = Math.round(cfg.maxEpisodeSteps);
      if (cfg.resetPolicy === "auto" || cfg.resetPolicy === "reject") config.resetPolicy = cfg.resetPolicy;
      if (cfg.rewardSparse === "on" || cfg.rewardSparse === "off") config.rewardSparse = cfg.rewardSparse;
      if (typeof cfg.rewardMean === "number") config.rewardMean = cfg.rewardMean;
      if (typeof cfg.rewardStd === "number" && cfg.rewardStd >= 0) config.rewardStd = cfg.rewardStd;
    }
    if (kind === "agent") {
      if (typeof cfg.policyMs === "number" && cfg.policyMs >= 0) config.policyMs = cfg.policyMs;
      if (typeof cfg.explorationPct === "number") config.explorationPct = Math.max(0, Math.min(100, cfg.explorationPct));
      if (cfg.actionSpace === "discrete" || cfg.actionSpace === "continuous") config.actionSpace = cfg.actionSpace;
      if (typeof cfg.actionsN === "number" && cfg.actionsN >= 1) config.actionsN = Math.round(cfg.actionsN);
    }
    if (kind === "rewardmodel") {
      if (typeof cfg.scoreMs === "number" && cfg.scoreMs >= 0) config.scoreMs = cfg.scoreMs;
      if (cfg.pairMode === "on" || cfg.pairMode === "off") config.pairMode = cfg.pairMode;
      if (typeof cfg.rewardBias === "number") config.rewardBias = cfg.rewardBias;
    }
    if (kind === "replay") {
      const batchSz = typeof cfg.sampleBatchSize === "number" ? cfg.sampleBatchSize : typeof cfg.batchSize === "number" ? cfg.batchSize : undefined;
      if (batchSz !== undefined && batchSz >= 1) config.sampleBatchSize = Math.round(batchSz);
      if (typeof cfg.sampleMs === "number" && cfg.sampleMs >= 0) config.sampleMs = cfg.sampleMs;
    }
    if (kind === "rltrainer") {
      if (typeof cfg.gpuSlots === "number" && cfg.gpuSlots >= 1) {
        config.gpuSlots = Math.round(cfg.gpuSlots);
        config.capacity = Math.round(cfg.gpuSlots);
      }
      if (typeof cfg.batchSize === "number" && cfg.batchSize >= 1) config.batchSize = Math.round(cfg.batchSize);
      if (typeof cfg.tokensPerSample === "number" && cfg.tokensPerSample >= 1) config.tokensPerSample = Math.round(cfg.tokensPerSample);
      if (typeof cfg.epochsPerBatch === "number" && cfg.epochsPerBatch >= 1) config.epochsPerBatch = Math.round(cfg.epochsPerBatch);
      if (typeof cfg.tokPerSecPerGpu === "number" && cfg.tokPerSecPerGpu > 0) config.tokPerSecPerGpu = cfg.tokPerSecPerGpu;
      if (typeof cfg.pricePer1M === "number" && cfg.pricePer1M >= 0) config.pricePer1M = cfg.pricePer1M;
      if (typeof cfg.checkpointEveryFrac === "number" && cfg.checkpointEveryFrac > 0 && cfg.checkpointEveryFrac <= 1) config.checkpointEveryFrac = cfg.checkpointEveryFrac;
      if (typeof cfg.inferencePremiumPct === "number" && cfg.inferencePremiumPct >= 0) config.inferencePremiumPct = cfg.inferencePremiumPct;
      if (cfg.algorithm === "grpo" || cfg.algorithm === "ppo" || cfg.algorithm === "dpo") config.algorithm = cfg.algorithm;
      if (typeof cfg.refModelKl === "boolean") config.refModelKl = cfg.refModelKl;
      if (cfg.gpuMode === "disaggregated" || cfg.gpuMode === "colocated") config.gpuMode = cfg.gpuMode;
      if (cfg.syncMode === "blocking" || cfg.syncMode === "async") config.syncMode = cfg.syncMode;
      if (typeof cfg.syncPauseMs === "number" && cfg.syncPauseMs >= 0) config.syncPauseMs = cfg.syncPauseMs;
      if (typeof cfg.syncEverySteps === "number" && cfg.syncEverySteps >= 1) config.syncEverySteps = Math.round(cfg.syncEverySteps);
      if (typeof cfg.maxStalenessSteps === "number" && cfg.maxStalenessSteps >= 0) config.maxStalenessSteps = Math.round(cfg.maxStalenessSteps);
      // Duration is the documented formula. Algorithm and KL factors are assumptions labelled in the inspector.
      const batch = Math.max(1, Math.floor(config.batchSize ?? 32));
      const tok = Math.max(1, Math.floor(config.tokensPerSample ?? 512));
      const epochs = Math.max(1, Math.floor(config.epochsPerBatch ?? 4));
      const rate = Math.max(1, config.tokPerSecPerGpu ?? 20000);
      const slots = Math.max(1, config.gpuSlots ?? config.capacity ?? 2);
      let factor = config.algorithm === "ppo" ? 1.25 : config.algorithm === "dpo" ? 0.8 : 1;
      if (config.refModelKl !== false) factor += 0.3;
      config.serviceMs = ((batch * tok * epochs) / (rate * slots)) * 1000 * factor;
      config.serviceCv = 0;
    }
    if (kind === "sandbox") {
      const replicas = typeof cfg.replicas === "number" && cfg.replicas >= 1 ? Math.round(cfg.replicas) : undefined;
      // Each sandbox replica is one container. The generic fleet mapping above
      // also writes `instances`, which would multiply the pool by itself.
      const containers = node.data.resources.replicas > 1 ? Math.round(node.data.resources.replicas) : replicas;
      if (containers !== undefined) {
        config.replicas = containers;
        config.capacity = containers;
        config.instances = 1;
      }
      if (typeof cfg.coldStartMs === "number" && cfg.coldStartMs >= 0) config.coldStartMs = cfg.coldStartMs;
      if (typeof cfg.execMeanMs === "number" && cfg.execMeanMs >= 0) config.execMeanMs = cfg.execMeanMs;
      if (typeof cfg.timeoutMs === "number" && cfg.timeoutMs >= 0) config.timeoutMs = Math.round(cfg.timeoutMs);
      if (typeof cfg.timeoutRatePct === "number") config.timeoutRatePct = Math.max(0, Math.min(100, cfg.timeoutRatePct));
      if (typeof cfg.oomRatePct === "number") config.oomRatePct = Math.max(0, Math.min(100, cfg.oomRatePct));
      if (typeof cfg.testFailPct === "number") config.testFailPct = Math.max(0, Math.min(100, cfg.testFailPct));
      config.serviceMs = 0;
      config.serviceCv = 0;
    }
    if (kind === "menv") {
      if (typeof cfg.nAgents === "number" && cfg.nAgents >= 1) config.nAgents = Math.round(cfg.nAgents);
      if (typeof cfg.stepMs === "number" && cfg.stepMs >= 0) config.stepMs = cfg.stepMs;
      if (typeof cfg.maxEpisodeSteps === "number" && cfg.maxEpisodeSteps >= 1) config.maxEpisodeSteps = Math.round(cfg.maxEpisodeSteps);
      if (cfg.rewardMode === "shared" || cfg.rewardMode === "competitive" || cfg.rewardMode === "independent") config.rewardMode = cfg.rewardMode;
      if (cfg.stepOrder === "simultaneous" || cfg.stepOrder === "roundRobin") config.stepOrder = cfg.stepOrder;
    }
    if (kind === "venv") {
      if (typeof cfg.nEnvs === "number" && cfg.nEnvs >= 1) config.nEnvs = Math.round(cfg.nEnvs);
      if (typeof cfg.stepMs === "number" && cfg.stepMs >= 0) config.stepMs = cfg.stepMs;
      if (typeof cfg.maxEpisodeSteps === "number" && cfg.maxEpisodeSteps >= 1) config.maxEpisodeSteps = Math.round(cfg.maxEpisodeSteps);
      if (cfg.batchStep === "on" || cfg.batchStep === "off") config.batchStep = cfg.batchStep;
    }
    if (kind === "curriculum") {
      if (typeof cfg.startDifficultyPct === "number") config.startDifficultyPct = Math.max(0, Math.min(100, cfg.startDifficultyPct));
      if (typeof cfg.endDifficultyPct === "number") config.endDifficultyPct = Math.max(0, Math.min(100, cfg.endDifficultyPct));
      if (typeof cfg.curriculumEpisodes === "number" && cfg.curriculumEpisodes >= 1) config.curriculumEpisodes = Math.round(cfg.curriculumEpisodes);
    }
    if (kind === "selfplay") {
      if (typeof cfg.matchMs === "number" && cfg.matchMs >= 0) config.matchMs = cfg.matchMs;
      if (typeof cfg.opponentPoolSize === "number" && cfg.opponentPoolSize >= 1) config.opponentPoolSize = Math.round(cfg.opponentPoolSize);
      if (typeof cfg.winReward === "number") config.winReward = cfg.winReward;
      if (typeof cfg.drawReward === "number") config.drawReward = cfg.drawReward;
      if (typeof cfg.eloStart === "number") config.eloStart = cfg.eloStart;
      if (typeof cfg.winProbPct === "number") config.winProbPct = Math.max(0, Math.min(100, cfg.winProbPct));
    }
    if (kind === "rewardshaper") {
      if (cfg.shapingMode === "off" || cfg.shapingMode === "potential" || cfg.shapingMode === "countBased") config.shapingMode = cfg.shapingMode;
      if (typeof cfg.potentialScale === "number") config.potentialScale = cfg.potentialScale;
      if (typeof cfg.stepPenalty === "number") config.stepPenalty = cfg.stepPenalty;
      if (typeof cfg.sparseReward === "number") config.sparseReward = cfg.sparseReward;
    }

    /* Buildsys wave-4: RAG pipeline */
    if (kind === "chunker") {
      if (typeof cfg.chunkSize === "number" && cfg.chunkSize >= 1) config.chunkSize = Math.round(cfg.chunkSize);
      if (typeof cfg.overlapPct === "number") config.overlapPct = Math.max(0, Math.min(99, cfg.overlapPct));
      if (typeof cfg.fanoutCount === "number" && cfg.fanoutCount >= 1) config.fanoutCount = Math.round(cfg.fanoutCount);
      if (typeof cfg.promptTokens === "number" && cfg.promptTokens >= 1) config.promptTokens = Math.round(cfg.promptTokens);
    }
    if (kind === "decomposer") {
      if (typeof cfg.promptTokens === "number" && cfg.promptTokens >= 1) config.promptTokens = Math.round(cfg.promptTokens);
      if (typeof cfg.maxSubQueries === "number" && cfg.maxSubQueries >= 1) config.maxSubQueries = Math.round(cfg.maxSubQueries);
      if (typeof cfg.decompositionLatencyMs === "number" && cfg.decompositionLatencyMs >= 0) config.decompositionLatencyMs = cfg.decompositionLatencyMs;
    }
    if (kind === "citation") {
      if (typeof cfg.verificationLatencyMs === "number" && cfg.verificationLatencyMs >= 0) config.verificationLatencyMs = cfg.verificationLatencyMs;
      if (typeof cfg.groundingThresholdPct === "number") config.groundingThresholdPct = Math.max(0, Math.min(100, cfg.groundingThresholdPct));
      if (typeof cfg.strictMode === "boolean" || typeof cfg.strictMode === "number") config.strictMode = Boolean(cfg.strictMode);
    }
    if (kind === "intent") {
      if (typeof cfg.classificationLatencyMs === "number" && cfg.classificationLatencyMs >= 0) config.classificationLatencyMs = cfg.classificationLatencyMs;
      if (typeof cfg.retrievalSharePct === "number") config.retrievalSharePct = Math.max(0, Math.min(100, cfg.retrievalSharePct));
      if (typeof cfg.generalSharePct === "number") config.generalSharePct = Math.max(0, Math.min(100, cfg.generalSharePct));
      if (typeof cfg.calcSharePct === "number") config.calcSharePct = Math.max(0, Math.min(100, cfg.calcSharePct));
    }
    if (kind === "decay") {
      if (typeof cfg.ttlSec === "number" && cfg.ttlSec >= 0) config.ttlSec = cfg.ttlSec;
      if (typeof cfg.decayRatePct === "number") config.decayRatePct = Math.max(0, Math.min(100, cfg.decayRatePct));
    }
    if (kind === "guard") {
      if (typeof cfg.contextLimit === "number" && cfg.contextLimit >= 1) config.contextLimit = Math.round(cfg.contextLimit);
      if (typeof cfg.reserveForOutput === "number" && cfg.reserveForOutput >= 0) config.reserveForOutput = Math.round(cfg.reserveForOutput);
      if (typeof cfg.promptTokens === "number" && cfg.promptTokens >= 0) config.promptTokens = Math.round(cfg.promptTokens);
      if (typeof cfg.outputTokens === "number" && cfg.outputTokens >= 0) config.outputTokens = Math.round(cfg.outputTokens);
      if (typeof cfg.truncateOldest === "boolean" || typeof cfg.truncateOldest === "number") config.truncateOldest = Boolean(cfg.truncateOldest);
    }
    if (kind === "ragtrace") {
      if (typeof cfg.traceEmbedding === "boolean" || typeof cfg.traceEmbedding === "number") config.traceEmbedding = Boolean(cfg.traceEmbedding);
      if (typeof cfg.traceRetrieve === "boolean" || typeof cfg.traceRetrieve === "number") config.traceRetrieve = Boolean(cfg.traceRetrieve);
      if (typeof cfg.traceRerank === "boolean" || typeof cfg.traceRerank === "number") config.traceRerank = Boolean(cfg.traceRerank);
      if (typeof cfg.traceGenerate === "boolean" || typeof cfg.traceGenerate === "number") config.traceGenerate = Boolean(cfg.traceGenerate);
      if (typeof cfg.overheadMsPerStage === "number" && cfg.overheadMsPerStage >= 0) config.overheadMsPerStage = cfg.overheadMsPerStage;
    }

    if (kind === "client") {
      config.rps = clientRps.get(node.id) ?? 0;
      // Inspector traffic fields win; carried lesson config (bs) is the
      // fallback so a lesson's pattern survives the document round-trip
      // instead of silently reverting to the preset steady pattern.
      const traffic = (typeof cfg.traffic === "string" ? cfg.traffic : bs.traffic) as NodeConfig["traffic"] | undefined;
      if (traffic && TRAFFIC_PATTERNS.has(traffic)) config.traffic = traffic;
      const periodS = typeof cfg.trafficPeriodS === "number" ? cfg.trafficPeriodS : typeof bs.trafficPeriodS === "number" ? bs.trafficPeriodS : undefined;
      if (periodS !== undefined && periodS > 0) config.trafficPeriodS = periodS;
      const burstSize = typeof cfg.burstSize === "number" ? cfg.burstSize : typeof bs.burstSize === "number" ? bs.burstSize : undefined;
      if (burstSize !== undefined && burstSize >= 1) config.burstSize = Math.round(burstSize);
    }
    // Per-node knobs (upstream Inspector) win over the global run options;
    // both lose to an explicit inspector value, and the global fallback
    // never stomps a carried vendor value.
    if (typeof cfg.timeoutMs === "number" && cfg.timeoutMs >= 0) config.timeoutMs = Math.round(cfg.timeoutMs);
    else if (timeoutMs > 0 && kind !== "client" && typeof bs.timeoutMs !== "number") config.timeoutMs = timeoutMs;
    if (typeof cfg.retries === "number" && cfg.retries >= 0) config.retries = Math.round(cfg.retries);
    else if (retries > 0 && kind !== "client" && typeof bs.retries !== "number") config.retries = retries;
    // (bsConfig was applied at the top of this mapping, before every
    // inspector field above — see the precedence note there.)
    const sizeW =
      typeof node.width === "number" && Number.isFinite(node.width)
        ? Math.min(420, Math.max(192, Math.round(node.width)))
        : undefined;
    const sizeH =
      typeof node.height === "number" && Number.isFinite(node.height)
        ? Math.min(280, Math.max(88, Math.round(node.height)))
        : undefined;
    return {
      id: node.id,
      kind,
      label: node.data.label,
      x: node.position.x,
      y: node.position.y,
      config,
      ...(sizeW ? { w: sizeW } : {}),
      ...(sizeH ? { h: sizeH } : {}),
    };
  });

  const topology: Topology = {
    nodes,
    edges: document.edges
      .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
      .map((e) => ({
        id: e.id,
        from: e.source,
        to: e.target,
        weight: e.data?.weight ?? 1,
        ...(e.data?.mode && e.data.mode !== "request" ? { mode: e.data.mode } : {}),
        ...(e.data?.mode === "batch"
          ? {
              batchSize: Math.max(1, Math.min(10000, Math.round(e.data.batchSize ?? 16))),
              barrierMode: e.data.barrierMode === "group" ? "group" as const : "count" as const,
              ...(typeof e.data.zeroVarianceDropPct === "number" ? { zeroVarianceDropPct: e.data.zeroVarianceDropPct } : {}),
            }
          : {}),
      })),
    ...(document.groups && document.groups.length > 0
      ? { annotations: sectionsForGroups(document) }
      : {}),
  };
  inheritKvFleet(topology);
  if (seed !== undefined) topology.seed = seed >>> 0;
  // Document-carried schedule (lesson faults) plus any run-option faults.
  const schedule: FaultEvent[] = [
    ...(((document.faults ?? []) as unknown) as FaultEvent[]),
    ...(faults && faults.length > 0 ? faultEvents(faults) : []),
  ];
  if (schedule.length > 0) topology.faults = schedule;
  return topology;
}
