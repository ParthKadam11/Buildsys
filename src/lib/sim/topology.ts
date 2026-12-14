import { defaultConfig } from "../../vendor/sim/sim/presets";
import type { FaultEvent, NodeConfig, NodeKind, SimNode, Topology } from "../../vendor/sim/sim/types";
import type { WorkspaceDocument } from "../domain";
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
      data: { protocol: "HTTP", ...(e.weight !== 1 ? { weight: e.weight } : {}) },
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

export function buildTopology(document: WorkspaceDocument, options: TopologyOptions): Topology {
  const { trafficRps, timeoutMs = 0, retries = 0, faults, seed } = options;
  const clients = document.nodes.filter((n) => n.data.registryType === "client");
  const perClientRps = clients.length > 0 ? trafficRps / clients.length : 0;
  const nodeIds = new Set(document.nodes.map((n) => n.id));

  const nodes: SimNode[] = document.nodes.map((node) => {
    const kind = OUR_TO_THEIRS[node.data.registryType] ?? "service";
    const config = { ...defaultConfig(kind) };
    const cfg = node.data.config as Record<string, unknown>;
    // Carried vendor config (lesson-installed nodes): applied FIRST so every
    // inspector mapping below wins over it. It previously applied last,
    // which silently stomped inspector edits on lesson nodes.
    const bs = (cfg.bsConfig && typeof cfg.bsConfig === "object" ? cfg.bsConfig : {}) as Record<string, unknown>;
    Object.assign(config, bs);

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
    if (num(cfg.authFailRatePct) !== undefined) config.authFailRate = clamp01(num(cfg.authFailRatePct)! / 100);
    if (num(cfg.keySkew) !== undefined) config.keySkew = Math.min(2, Math.max(0, num(cfg.keySkew)!));
    if (num(cfg.herdSize) !== undefined) config.herdSize = Math.max(0, Math.round(num(cfg.herdSize)!));
    if (num(cfg.herdSpreadMs) !== undefined) config.herdSpreadMs = Math.max(0, Math.round(num(cfg.herdSpreadMs)!));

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
      if (typeof cfg.cacheTtlSec === "number" && cfg.cacheTtlSec >= 0) {
        config.cacheTtlMs = Math.min(60000, Math.round(cfg.cacheTtlSec * 1000));
      }
    }

    // API gateway token bucket + auth (vendor apigateway knobs).
    if (kind === "apigateway") {
      if (typeof cfg.rateLimitRps === "number" && cfg.rateLimitRps >= 0) config.rateLimitRps = cfg.rateLimitRps;
      if (typeof cfg.burst === "number" && cfg.burst >= 0) config.burst = Math.round(cfg.burst);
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
      const capSec = escalate > 0 ? Math.min(reviewSec, escalate) : reviewSec;
      config.serviceMs = Math.max(0, capSec) * 1000;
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

    if (kind === "client") {
      if (typeof bs.rps !== "number") config.rps = perClientRps;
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
      .map((e) => ({ id: e.id, from: e.source, to: e.target, weight: e.data?.weight ?? 1 })),
  };
  if (seed !== undefined) topology.seed = seed >>> 0;
  // Document-carried schedule (lesson faults) plus any run-option faults.
  const schedule: FaultEvent[] = [
    ...(((document.faults ?? []) as unknown) as FaultEvent[]),
    ...(faults && faults.length > 0 ? faultEvents(faults) : []),
  ];
  if (schedule.length > 0) topology.faults = schedule;
  return topology;
}
