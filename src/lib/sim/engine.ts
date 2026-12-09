import type { ComponentCategory, WorkspaceDocument } from "../domain";
import { getComponentDefinition } from "../registry";

/**
 * Archflow simulation engine (original implementation, inspired by
 * BreakScale's measured discrete-event approach).
 *
 * Requests are tokens travelling the architecture graph. Each component has
 * finite service slots; excess tokens wait in a FIFO queue or are shed.
 * Service times are gamma-distributed, latency percentiles are measured
 * from completed tokens, and a seeded RNG makes runs reproducible.
 *
 * The engine is steppable: `advanceTo(ms)` processes every event up to a
 * simulated time, so the UI can drive it live at any speed, change traffic
 * mid-run, and inject faults while `simulateArchitecture` (below) runs the
 * same core to completion for exact batch results.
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
  /** Simulated network transit time per hop. 0 for batch runs; ~180ms makes tokens visibly flow in live mode. */
  transitMs?: number;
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

export interface LiveNodeSnapshot extends NodeSimStats {
  busy: number;
  slots: number;
  queueNow: number;
  cacheMisses: number;
}

export interface LiveTokenView {
  id: number;
  kind: "request" | "job";
  state: "transit" | "service" | "queue";
  fromNodeId?: string;
  toNodeId?: string;
  nodeId?: string;
  queueIndex?: number;
  transitStartMs: number;
  transitEndMs: number;
  stateSinceMs: number;
  abandoned: boolean;
}

export interface EdgeOutcomeCounts {
  source: string;
  target: string;
  sent: number;
  ok: number;
  fail: number;
  refused: number;
  lost: number;
  retry: number;
}

/** Per-edge rates fed to the traffic-dot layer (shares are 0..1 fractions). */
export interface EdgeDotStats {
  sentRate: number;
  /** [ok, fail, refused, lost, pending] shares of sends. */
  mix: [number, number, number, number, number];
  retryShare: number;
}

export interface LiveSnapshot {
  timeMs: number;
  durationMs: number;
  finished: boolean;
  offered: number;
  completed: number;
  failed: number;
  inflight: number;
  retries: number;
  jobsCompleted: number;
  acceptedAsync: number;
  successRate: number;
  meanLatencyMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  failureReasons: Record<string, number>;
  bottleneckNodeId: string | null;
  bottleneckLabel: string | null;
  nodes: LiveNodeSnapshot[];
  tokens: LiveTokenView[];
  edges: EdgeOutcomeCounts[];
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

interface TypeBehavior {
  slotsPerReplica: number;
  serviceMs: number;
  cv: number;
  queueLimit: number;
}

const BEHAVIOR: Record<string, TypeBehavior> = {
  client: { slotsPerReplica: 100000, serviceMs: 0, cv: 0, queueLimit: 0 },
  "api-gateway": { slotsPerReplica: 50, serviceMs: 5, cv: 0.6, queueLimit: 1000 },
  "load-balancer": { slotsPerReplica: 100, serviceMs: 2, cv: 0.4, queueLimit: 1000 },
  server: { slotsPerReplica: 20, serviceMs: 25, cv: 0.7, queueLimit: 500 },
  worker: { slotsPerReplica: 10, serviceMs: 100, cv: 0.8, queueLimit: 1000 },
  serverless: { slotsPerReplica: 200, serviceMs: 30, cv: 0.9, queueLimit: 1000 },
  database: { slotsPerReplica: 20, serviceMs: 8, cv: 0.5, queueLimit: 200 },
  "read-replica": { slotsPerReplica: 20, serviceMs: 6, cv: 0.5, queueLimit: 200 },
  cache: { slotsPerReplica: 100, serviceMs: 1, cv: 0.4, queueLimit: 1000 },
  "message-queue": { slotsPerReplica: 100, serviceMs: 2, cv: 0.4, queueLimit: 100000 },
  "stream-broker": { slotsPerReplica: 100, serviceMs: 3, cv: 0.5, queueLimit: 100000 },
  "object-storage": { slotsPerReplica: 50, serviceMs: 20, cv: 0.8, queueLimit: 1000 },
  cdn: { slotsPerReplica: 200, serviceMs: 1, cv: 0.4, queueLimit: 1000 },
  "rate-limiter": { slotsPerReplica: 100, serviceMs: 1, cv: 0.3, queueLimit: 0 },
  "circuit-breaker": { slotsPerReplica: 100, serviceMs: 1, cv: 0.3, queueLimit: 0 },
};

const CACHE_HIT_BY_EVICTION: Record<string, number> = { LRU: 0.85, LFU: 0.9, TTL: 0.75 };
const MAX_OFFERED = 500_000;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gammaSample(rng: () => number, meanMs: number, cv: number): number {
  if (meanMs <= 0) return 0;
  if (cv <= 0) return meanMs;
  const shape = 1 / (cv * cv);
  const scale = meanMs * cv * cv;
  if (shape < 1) {
    const u = Math.max(rng(), 1e-12);
    return gammaSample(rng, meanMs, 1) * Math.pow(u, 1 / shape) * shape;
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      const u1 = Math.max(rng(), 1e-12);
      const u2 = rng();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return Math.max(0.01, d * v * scale);
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return Math.max(0.01, d * v * scale);
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

interface Token {
  id: number;
  startAt: number;
  retriesUsed: number;
  abandoned: boolean;
  kind: "request" | "job";
  path: string[];
  pending: { target: string; from: string }[];
  cacheHitAt?: string;
  state: "transit" | "service" | "queue";
  fromNodeId?: string;
  toNodeId?: string;
  currentNodeId?: string;
  transitStartMs: number;
  transitEndMs: number;
  queueIndex: number;
  stateSinceMs: number;
  transitAccumMs: number;
}

interface NodeRuntime {
  id: string;
  type: string;
  label: string;
  category: string;
  slots: number;
  serviceMs: number;
  cv: number;
  queueLimit: number;
  busy: number;
  queue: Token[];
  bufferedJobs: number;
  maxQueueDepth: number;
  queueDepthIntegral: number;
  lastQueueSampleAt: number;
  processed: number;
  failed: number;
  cacheHits: number;
  cacheMisses: number;
  busyMs: number;
  serviceStartByToken: Map<number, number>;
  waitMsTotal: number;
  serviceMsTotal: number;
  jobsCompleted: number;
  rrCounter: number;
  bucketTokens: number;
  bucketUpdatedAt: number;
  breakerOpenUntil: number;
  breakerStreak: number;
  hitRate?: number;
  rateLimitRps?: number;
  burst?: number;
}

type SimEvent =
  | { time: number; seq: number; kind: "arrival"; nodeId: string; token: Token }
  | { time: number; seq: number; kind: "service-done"; nodeId: string; token: Token }
  | { time: number; seq: number; kind: "job-done"; nodeId: string };

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

class EventQueue {
  private items: SimEvent[] = [];
  push(event: SimEvent) {
    const items = this.items;
    items.push(event);
    let i = items.length - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.less(items[i], items[parent])) {
        [items[i], items[parent]] = [items[parent], items[i]];
        i = parent;
      } else break;
    }
  }
  peek(): SimEvent | undefined { return this.items[0]; }
  pop(): SimEvent | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (last && items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.less(items[left], items[smallest])) smallest = left;
        if (right < items.length && this.less(items[right], items[smallest])) smallest = right;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }
  get size() { return this.items.length; }
  private less(a: SimEvent, b: SimEvent) {
    return a.time < b.time || (a.time === b.time && a.seq < b.seq);
  }
}

export class SimEngine {
  readonly durationMs: number;
  private readonly document: WorkspaceDocument;
  private readonly rng: () => number;
  private readonly nodesById = new Map<string, WorkspaceDocument["nodes"][number]>();
  private readonly outgoing = new Map<string, string[]>();
  private readonly runtime = new Map<string, NodeRuntime>();
  private readonly entryNodes: WorkspaceDocument["nodes"];
  private readonly events = new EventQueue();
  private readonly activeTokens = new Map<number, Token>();
  private readonly faultsByNode = new Map<string, SimFault[]>();
  private readonly edgeTallies = new Map<string, EdgeOutcomeCounts>();
  private trafficRps: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private transitMs: number;

  private seq = 0;
  private tokenSeq = 0;
  private nextArrivalByEntry = new Map<string, number>();
  private nowMs = 0;
  private guard = 0;

  offered = 0;
  completed = 0;
  failed = 0;
  inflight = 0;
  retries = 0;
  abandonedCompleted = 0;
  acceptedAsync = 0;
  jobsCompleted = 0;
  readonly failureReasons: Record<string, number> = {};
  private readonly latencies: number[] = [];
  private readonly completedTimes: number[] = [];
  private readonly failedTimes: number[] = [];
  private readonly latencySumBySec = new Map<number, number>();
  private readonly latencyCountBySec = new Map<number, number>();

  constructor(document: WorkspaceDocument, options: SimulateOptions) {
    if (!Number.isFinite(options.trafficRps) || options.trafficRps <= 0) throw new Error("Traffic must be greater than zero requests per second.");
    if (!Number.isFinite(options.durationSec) || options.durationSec <= 0) throw new Error("Duration must be greater than zero seconds.");
    const planned = Math.floor(options.trafficRps * options.durationSec);
    if (planned > MAX_OFFERED) {
      throw new Error(`That run would offer ${planned.toLocaleString()} requests. Reduce traffic or duration so the run stays under ${MAX_OFFERED.toLocaleString()}.`);
    }
    this.document = document;
    this.durationMs = options.durationSec * 1000;
    this.trafficRps = options.trafficRps;
    this.timeoutMs = options.timeoutMs ?? 0;
    this.maxRetries = options.maxRetries ?? 0;
    this.transitMs = options.transitMs ?? 0;
    this.rng = mulberry32(options.seed);

    for (const node of document.nodes) this.nodesById.set(node.id, node);
    const indegree = new Map<string, number>(document.nodes.map((n) => [n.id, 0]));
    for (const edge of document.edges) {
      if (!this.nodesById.has(edge.source) || !this.nodesById.has(edge.target)) continue;
      this.outgoing.set(edge.source, [...(this.outgoing.get(edge.source) ?? []), edge.target]);
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    }
    const clients = document.nodes.filter((n) => n.data.registryType === "client");
    this.entryNodes = clients.length > 0 ? clients : document.nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0);
    if (this.entryNodes.length === 0) throw new Error("Add a Client (or an entry component with no incoming connections) before running a simulation.");

    for (const node of document.nodes) {
      const type = node.data.registryType;
      const behavior = BEHAVIOR[type] ?? BEHAVIOR.server;
      const config = node.data.config as Record<string, unknown>;
      const replicas = Math.max(1, Math.round((typeof config.replicas === "number" ? config.replicas : node.data.resources.replicas) || 1));
      const rt: NodeRuntime = {
        id: node.id,
        type,
        label: node.data.label,
        category: getComponentDefinition(type)?.category ?? "Unknown",
        slots: Math.max(1, behavior.slotsPerReplica * replicas),
        serviceMs: node.data.resources.latencyMs > 0 ? node.data.resources.latencyMs : behavior.serviceMs,
        cv: behavior.cv,
        queueLimit: behavior.queueLimit,
        busy: 0,
        queue: [],
        bufferedJobs: 0,
        maxQueueDepth: 0,
        queueDepthIntegral: 0,
        lastQueueSampleAt: 0,
        processed: 0,
        failed: 0,
        cacheHits: 0,
        cacheMisses: 0,
        busyMs: 0,
        serviceStartByToken: new Map(),
        waitMsTotal: 0,
        serviceMsTotal: 0,
        jobsCompleted: 0,
        rrCounter: 0,
        bucketTokens: options.trafficRps,
        bucketUpdatedAt: 0,
        breakerOpenUntil: 0,
        breakerStreak: 0,
      };
      if (type === "cache") {
        const eviction = typeof config.eviction === "string" ? config.eviction : "LRU";
        rt.hitRate = typeof config.hitRate === "number" ? config.hitRate : (CACHE_HIT_BY_EVICTION[eviction] ?? 0.85);
      }
      if (type === "cdn") rt.hitRate = 0.9;
      if (type === "rate-limiter") {
        rt.rateLimitRps = typeof config.rateLimitRps === "number" ? config.rateLimitRps : 1000;
        rt.burst = typeof config.burst === "number" ? config.burst : 20;
      }
      this.runtime.set(node.id, rt);
    }

    for (const fault of options.faults ?? []) this.addFault(fault);
    for (const entry of this.entryNodes) {
      this.nextArrivalByEntry.set(entry.id, this.drawInterarrival());
    }
  }

  get timeMs() { return this.nowMs; }
  get finished() { return this.nowMs >= this.durationMs; }

  setTrafficRps(rps: number) {
    if (Number.isFinite(rps) && rps > 0) this.trafficRps = rps;
  }

  /** Visual transit time per hop (excluded from measured latency). Live UI scales this with playback speed so tokens keep a constant screen velocity. */
  setTransitMs(ms: number) {
    if (Number.isFinite(ms) && ms >= 0) this.transitMs = ms;
  }

  addFault(fault: SimFault) {
    if (!this.nodesById.has(fault.nodeId)) return;
    this.faultsByNode.set(fault.nodeId, [...(this.faultsByNode.get(fault.nodeId) ?? []), fault]);
  }

  /** Remove faults that are still active or in the future (heals nodes now). */
  clearActiveFaults() {
    const t = this.nowMs / 1000;
    for (const [nodeId, list] of this.faultsByNode) {
      const kept = list.filter((f) => f.toSec <= t);
      if (kept.length) this.faultsByNode.set(nodeId, kept);
      else this.faultsByNode.delete(nodeId);
    }
  }

  private drawInterarrival(): number {
    const perEntryRps = this.trafficRps / this.entryNodes.length;
    const u = Math.max(this.rng(), 1e-12);
    return (-Math.log(u) * 1000) / Math.max(0.0001, perEntryRps);
  }

  private tallyEdge(from: string | undefined, to: string, field: "sent" | "ok" | "fail" | "refused" | "lost" | "retry") {
    if (!from || from === to) return;
    const key = `${from}\u0000${to}`;
    let entry = this.edgeTallies.get(key);
    if (!entry) {
      entry = { source: from, target: to, sent: 0, ok: 0, fail: 0, refused: 0, lost: 0, retry: 0 };
      this.edgeTallies.set(key, entry);
    }
    entry[field] += 1;
  }

  private faultAt(nodeId: string, nowMs: number): SimFault | undefined {
    const list = this.faultsByNode.get(nodeId);
    if (!list) return undefined;
    const t = nowMs / 1000;
    return list.find((f) => t >= f.fromSec && t <= f.toSec);
  }

  private schedule(event: DistributiveOmit<SimEvent, "seq">) {
    this.events.push({ ...event, seq: this.seq++ } as SimEvent);
  }

  private makeToken(startAt: number, retriesUsed: number, kind: Token["kind"] = "request"): Token {
    const token: Token = {
      id: ++this.tokenSeq,
      startAt,
      retriesUsed,
      abandoned: false,
      kind,
      path: [],
      pending: [],
      state: "transit",
      transitStartMs: startAt,
      transitEndMs: startAt,
      queueIndex: 0,
      stateSinceMs: startAt,
      transitAccumMs: 0,
    };
    this.activeTokens.set(token.id, token);
    return token;
  }

  private scheduleArrival(fromId: string, toId: string, token: Token, now: number) {
    if (token.kind === "request") {
      this.tallyEdge(fromId, toId, "sent");
      if (token.retriesUsed > 0) this.tallyEdge(fromId, toId, "retry");
    }
    token.fromNodeId = fromId;
    token.toNodeId = toId;
    token.currentNodeId = toId;
    token.state = "transit";
    token.stateSinceMs = now;
    token.transitAccumMs += this.transitMs;
    token.transitStartMs = now;
    token.transitEndMs = now + this.transitMs;
    this.schedule({ time: token.transitEndMs, kind: "arrival", nodeId: toId, token });
  }

  private sampleQueue(rt: NodeRuntime, now: number) {
    rt.queueDepthIntegral += rt.queue.length * (now - rt.lastQueueSampleAt);
    rt.lastQueueSampleAt = now;
    rt.maxQueueDepth = Math.max(rt.maxQueueDepth, rt.queue.length);
  }

  private configOf(nodeId: string) {
    return (this.nodesById.get(nodeId)?.data.config ?? {}) as Record<string, unknown>;
  }
  private breakerThreshold(nodeId: string) {
    const v = this.configOf(nodeId).failureThreshold;
    return typeof v === "number" && v > 0 ? Math.round(v) : 3;
  }
  private breakerCooldownMs(nodeId: string) {
    const v = this.configOf(nodeId).cooldownSec;
    return (typeof v === "number" && v > 0 ? v : 10) * 1000;
  }

  private recordSuccess(token: Token, now: number) {
    this.activeTokens.delete(token.id);
    if (token.kind === "job") return;
    if (token.abandoned) {
      this.abandonedCompleted += 1;
      return;
    }
    this.completed += 1;
    this.inflight -= 1;
    const latency = Math.max(0, now - token.startAt - token.transitAccumMs);
    this.latencies.push(latency);
    this.completedTimes.push(now);
    const sec = Math.floor(now / 1000);
    this.latencySumBySec.set(sec, (this.latencySumBySec.get(sec) ?? 0) + latency);
    this.latencyCountBySec.set(sec, (this.latencyCountBySec.get(sec) ?? 0) + 1);
    for (const nodeId of token.path) {
      const rt = this.runtime.get(nodeId);
      if (rt?.type === "circuit-breaker") rt.breakerStreak = 0;
    }
  }

  private spawnRetry(token: Token, now: number) {
    if (token.retriesUsed >= this.maxRetries) return false;
    this.retries += 1;
    this.offered += 1;
    this.inflight += 1;
    const retry = this.makeToken(now, token.retriesUsed + 1);
    retry.fromNodeId = this.entryNodes[0].id;
    retry.toNodeId = this.entryNodes[0].id;
    retry.currentNodeId = this.entryNodes[0].id;
    this.schedule({ time: now, kind: "arrival", nodeId: this.entryNodes[0].id, token: retry });
    return true;
  }

  private recordFailure(token: Token, nodeId: string, reason: string, now: number) {
    const rt = this.runtime.get(nodeId);
    if (rt) rt.failed += 1;
    if (token.kind === "request" && reason !== "no-healthy-target") {
      const kind = reason === "timeout" ? "lost"
        : reason === "node-down" ? "fail"
        : reason === "queue-full" || reason === "rate-limited" || reason === "circuit-open" ? "refused"
        : "fail";
      this.tallyEdge(token.fromNodeId, nodeId, kind);
    }
    this.activeTokens.delete(token.id);
    if (token.kind === "job") return;
    this.failed += 1;
    this.inflight -= 1;
    this.failedTimes.push(now);
    this.failureReasons[reason] = (this.failureReasons[reason] ?? 0) + 1;
    for (const pathNodeId of token.path) {
      const brt = this.runtime.get(pathNodeId);
      if (brt?.type === "circuit-breaker") {
        brt.breakerStreak += 1;
        if (brt.breakerStreak >= this.breakerThreshold(brt.id) && now >= brt.breakerOpenUntil) {
          brt.breakerOpenUntil = now + this.breakerCooldownMs(brt.id);
          brt.breakerStreak = 0;
        }
      }
    }
    if (!token.abandoned) this.spawnRetry(token, now);
  }

  private startService(rt: NodeRuntime, token: Token, now: number) {
    const fault = this.faultAt(rt.id, now);
    const multiplier = fault?.type === "crash" ? 1 : fault?.type === "slow" ? 5 : fault?.type === "stall" ? 20 : 1;
    const serviceMs = gammaSample(this.rng, rt.serviceMs * multiplier, rt.cv);
    rt.busy += 1;
    token.state = "service";
    token.stateSinceMs = now;
    token.currentNodeId = rt.id;
    rt.serviceStartByToken.set(token.id, now);
    rt.serviceMsTotal += serviceMs;
    this.schedule({ time: now + serviceMs, kind: "service-done", nodeId: rt.id, token });
  }

  private pullQueue(rt: NodeRuntime, now: number) {
    while (rt.busy < rt.slots && rt.queue.length > 0) {
      const next = rt.queue.shift();
      if (!next) break;
      this.sampleQueue(rt, now);
      rt.waitMsTotal += now - next.startAt;
      this.startService(rt, next, now);
    }
    rt.queue.forEach((token, index) => { token.queueIndex = index; });
  }

  private dispatchJobs(queueRt: NodeRuntime, now: number) {
    const workers = (this.outgoing.get(queueRt.id) ?? []).filter((id) => this.runtime.get(id)?.type === "worker");
    if (workers.length === 0) return;
    for (const workerId of workers) {
      const wrt = this.runtime.get(workerId);
      if (!wrt) continue;
      while (queueRt.bufferedJobs > 0 && wrt.busy < wrt.slots) {
        if (this.faultAt(workerId, now)?.type === "crash") break;
        queueRt.bufferedJobs -= 1;
        const job = this.makeToken(now, 0, "job");
        job.path = [queueRt.id, workerId];
        job.state = "service";
        job.stateSinceMs = now;
        job.currentNodeId = workerId;
        job.fromNodeId = queueRt.id;
        job.toNodeId = workerId;
        wrt.busy += 1;
        const fault = this.faultAt(workerId, now);
        const multiplier = fault?.type === "slow" ? 5 : fault?.type === "stall" ? 20 : 1;
        const serviceMs = gammaSample(this.rng, wrt.serviceMs * multiplier, wrt.cv);
        wrt.serviceStartByToken.set(job.id, now);
        wrt.serviceMsTotal += serviceMs;
        this.schedule({ time: now + serviceMs, kind: "job-done", nodeId: workerId });
      }
    }
  }

  private continuePending(token: Token, now: number) {
    const next = token.pending.shift();
    if (next) this.scheduleArrival(next.from, next.target, token, now);
    else this.recordSuccess(token, now);
  }

  private routeAfterService(rt: NodeRuntime, token: Token, now: number) {
    if (token.kind === "job") {
      this.recordSuccess(token, now);
      return;
    }
    if ((rt.type === "cache" || rt.type === "cdn") && rt.hitRate !== undefined && token.cacheHitAt === rt.id) {
      // Cache hit skips this node's own downstream, but parallel branches
      // the caller still expects (e.g. client -> gateway) still happen.
      this.continuePending(token, now);
      return;
    }
    const targets = this.outgoing.get(rt.id) ?? [];

    if (rt.type === "message-queue" || rt.type === "stream-broker") {
      const hasWorker = targets.some((id) => this.runtime.get(id)?.type === "worker");
      if (hasWorker) {
        rt.bufferedJobs += 1;
        this.acceptedAsync += 1;
        this.dispatchJobs(rt, now);
        this.continuePending(token, now);
        return;
      }
    }

    if (targets.length === 0) {
      // No downstream edges of our own: continue any remaining calls the
      // caller still expects (e.g. cache miss -> server), or finish.
      this.continuePending(token, now);
      return;
    }

    if (rt.type === "load-balancer") {
      const healthy = targets.filter((id) => this.faultAt(id, now)?.type !== "crash");
      const pool = healthy.length > 0 ? healthy : targets;
      const target = pool[rt.rrCounter % pool.length];
      rt.rrCounter += 1;
      if (healthy.length === 0) {
        this.recordFailure(token, target, "no-healthy-target", now);
        return;
      }
      this.scheduleArrival(rt.id, target, token, now);
      return;
    }

    token.pending = [...targets.map((target) => ({ target, from: rt.id })), ...token.pending];
    this.continuePending(token, now);
  }

  private arrive(nodeId: string, token: Token, now: number) {
    const rt = this.runtime.get(nodeId);
    if (!rt) return;
    token.path.push(nodeId);
    token.currentNodeId = nodeId;

    if (token.kind === "request" && this.timeoutMs > 0 && !token.abandoned && now - token.startAt > this.timeoutMs) {
      this.recordFailure(token, nodeId, "timeout", now);
      token.abandoned = true;
      this.activeTokens.set(token.id, token);
      this.inflight += 1;
      this.startService(rt, token, now);
      return;
    }

    const fault = this.faultAt(nodeId, now);
    if (fault?.type === "crash" && rt.type !== "client") {
      this.recordFailure(token, nodeId, "node-down", now);
      return;
    }

    if (rt.type === "circuit-breaker") {
      if (now < rt.breakerOpenUntil) {
        this.recordFailure(token, nodeId, "circuit-open", now);
        return;
      }
      if (rt.breakerOpenUntil !== 0 && now >= rt.breakerOpenUntil) rt.breakerOpenUntil = 0;
    }

    if (rt.type === "rate-limiter" && rt.rateLimitRps !== undefined) {
      const elapsedSec = (now - rt.bucketUpdatedAt) / 1000;
      rt.bucketTokens = Math.min(rt.burst ?? 20, rt.bucketTokens + elapsedSec * rt.rateLimitRps);
      rt.bucketUpdatedAt = now;
      if (rt.bucketTokens < 1) {
        this.recordFailure(token, nodeId, "rate-limited", now);
        return;
      }
      rt.bucketTokens -= 1;
    }

    if ((rt.type === "cache" || rt.type === "cdn") && rt.hitRate !== undefined && token.kind === "request") {
      if (this.rng() < rt.hitRate) {
        rt.cacheHits += 1;
        token.cacheHitAt = nodeId;
      } else {
        rt.cacheMisses += 1;
      }
    }

    if (rt.type === "client") {
      const targets = this.outgoing.get(nodeId) ?? [];
      if (targets.length === 0) {
        this.recordSuccess(token, now);
        return;
      }
      token.pending = targets.map((target) => ({ target, from: nodeId }));
      const next = token.pending.shift();
      if (next) this.scheduleArrival(next.from, next.target, token, now);
      return;
    }

    this.sampleQueue(rt, now);
    if (token.kind === "request") this.tallyEdge(token.fromNodeId, nodeId, "ok");
    if (rt.busy < rt.slots) {
      this.startService(rt, token, now);
    } else if (rt.queue.length < rt.queueLimit) {
      token.state = "queue";
      token.stateSinceMs = now;
      token.queueIndex = rt.queue.length;
      rt.queue.push(token);
      rt.maxQueueDepth = Math.max(rt.maxQueueDepth, rt.queue.length);
    } else {
      this.recordFailure(token, nodeId, "queue-full", now);
    }
  }

  private spawnDueArrival(entryId: string, at: number) {
    const token = this.makeToken(at, 0);
    token.fromNodeId = entryId;
    token.toNodeId = entryId;
    token.currentNodeId = entryId;
    token.transitStartMs = at;
    token.transitEndMs = at;
    this.offered += 1;
    this.inflight += 1;
    this.schedule({ time: at, kind: "arrival", nodeId: entryId, token });
    this.nextArrivalByEntry.set(entryId, at + this.drawInterarrival());
  }

  /**
   * Advance simulated time to `targetMs`, processing due events.
   * `maxEventsThisCall` bounds work per call so a single frame can never
   * monopolize the main thread; unprocessed time is picked up next frame.
   */
  advanceTo(targetMs: number, maxEventsThisCall = Number.POSITIVE_INFINITY) {
    const target = Math.min(Math.max(targetMs, this.nowMs), this.durationMs);
    const maxEvents = 8_000_000;
    let budget = maxEventsThisCall;
    let exceeded = false;
    for (;;) {
      if (this.guard++ > maxEvents) break;
      if (budget-- <= 0) { exceeded = true; break; }
      // Earliest pending arrival spawn.
      let spawnId: string | null = null;
      let spawnAt = Number.POSITIVE_INFINITY;
      for (const [entryId, at] of this.nextArrivalByEntry) {
        if (at < spawnAt) { spawnAt = at; spawnId = entryId; }
      }
      const nextEvent = this.events.peek();
      const eventAt = nextEvent?.time ?? Number.POSITIVE_INFINITY;

      if (spawnId !== null && spawnAt <= target && spawnAt <= eventAt) {
        this.spawnDueArrival(spawnId, spawnAt);
        continue;
      }
      if (!nextEvent || eventAt > target) break;
      const event = this.events.pop();
      if (!event) break;
      this.nowMs = Math.max(this.nowMs, event.time);
      const now = event.time;
      if (event.kind === "arrival") {
        this.arrive(event.nodeId, event.token, now);
      } else if (event.kind === "service-done") {
        const rt = this.runtime.get(event.nodeId);
        if (!rt) continue;
        const startedAt = rt.serviceStartByToken.get(event.token.id);
        rt.serviceStartByToken.delete(event.token.id);
        if (startedAt !== undefined) rt.busyMs += now - startedAt;
        rt.busy = Math.max(0, rt.busy - 1);
        rt.processed += 1;
        this.pullQueue(rt, now);
        this.routeAfterService(rt, event.token, now);
      } else {
        const rt = this.runtime.get(event.nodeId);
        if (!rt) continue;
        rt.busy = Math.max(0, rt.busy - 1);
        rt.jobsCompleted += 1;
        this.jobsCompleted += 1;
        for (const upstream of this.document.edges.filter((e) => e.target === event.nodeId)) {
          const qrt = this.runtime.get(upstream.source);
          if (qrt && (qrt.type === "message-queue" || qrt.type === "stream-broker")) this.dispatchJobs(qrt, now);
        }
      }
    }
    if (!exceeded) this.nowMs = target;
  }

  /** Run to completion quickly (batch mode). */
  runToEnd() {
    let iterations = 0;
    while (this.nowMs < this.durationMs && iterations++ < 100000) {
      this.advanceTo(this.durationMs, 20000);
    }
    // Drain events scheduled past the duration so in-flight tokens settle.
    // (advanceTo clamps to duration; events beyond it represent work still
    // in flight at the horizon and are reported as inflight.)
  }

  private latencyStats(useSample = false) {
    let source = this.latencies;
    if (useSample && source.length > 12000) {
      const stride = Math.ceil(source.length / 8000);
      source = source.filter((_, i) => i % stride === 0);
    }
    const sorted = [...source].sort((a, b) => a - b);
    const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
    return {
      mean,
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
    };
  }

  private nodeStats(atMs: number): LiveNodeSnapshot[] {
    const elapsed = Math.max(1, atMs);
    return [...this.runtime.values()].map((rt) => ({
      id: rt.id,
      label: rt.label,
      type: rt.type,
      category: rt.category,
      processed: rt.processed,
      failed: rt.failed,
      droppedCacheHits: rt.cacheHits,
      cacheMisses: rt.cacheMisses,
      utilization: Math.min(1, rt.busyMs / Math.max(1, rt.slots * elapsed)),
      avgQueueDepth: rt.queueDepthIntegral / elapsed,
      maxQueueDepth: rt.maxQueueDepth,
      avgLatencyMs: rt.processed > 0 ? rt.serviceMsTotal / rt.processed : 0,
      queueBuffered: rt.bufferedJobs,
      jobsCompleted: rt.jobsCompleted,
      busy: rt.busy,
      slots: rt.slots,
      queueNow: rt.queue.length,
    }));
  }

  /** Cheap per-frame token views for the live renderer (no percentile sorting). Hard-capped so render cost stays flat at any load. */
  snapshotTokens(cap = 300): LiveTokenView[] {
    const total = this.activeTokens.size;
    const stride = total > cap ? Math.ceil(total / cap) : 1;
    const tokens: LiveTokenView[] = [];
    for (const t of this.activeTokens.values()) {
      if (stride > 1 && t.id % stride !== 0) continue;
      tokens.push({
        id: t.id,
        kind: t.kind,
        state: t.state,
        fromNodeId: t.fromNodeId,
        toNodeId: t.toNodeId,
        nodeId: t.currentNodeId,
        queueIndex: t.queueIndex,
        transitStartMs: t.transitStartMs,
        transitEndMs: t.transitEndMs,
        stateSinceMs: t.stateSinceMs,
        abandoned: t.abandoned,
      });
    }
    return tokens;
  }

  snapshot(): LiveSnapshot {
    const stats = this.latencyStats(true);
    const nodes = this.nodeStats(this.nowMs);
    const bottleneck = [...nodes].filter((n) => n.type !== "client").sort((a, b) => b.utilization - a.utilization)[0] ?? null;
    const tokens = this.snapshotTokens();
    const successRate = this.completed + this.failed > 0 ? this.completed / (this.completed + this.failed) : 1;
    return {
      timeMs: this.nowMs,
      durationMs: this.durationMs,
      finished: this.finished,
      offered: this.offered,
      completed: this.completed,
      failed: this.failed,
      inflight: this.inflight,
      retries: this.retries,
      jobsCompleted: this.jobsCompleted,
      acceptedAsync: this.acceptedAsync,
      successRate,
      meanLatencyMs: stats.mean,
      p50Ms: stats.p50,
      p95Ms: stats.p95,
      p99Ms: stats.p99,
      failureReasons: { ...this.failureReasons },
      bottleneckNodeId: bottleneck?.id ?? null,
      bottleneckLabel: bottleneck?.label ?? null,
      nodes,
      tokens,
      edges: [...this.edgeTallies.values()].map((e) => ({ ...e })),
    };
  }

  finalize(): SimResult {
    for (const rt of this.runtime.values()) this.sampleQueue(rt, this.durationMs);
    const stats = this.latencyStats();
    const nodes: NodeSimStats[] = this.nodeStats(this.durationMs).map((n) => ({
      id: n.id,
      label: n.label,
      type: n.type,
      category: n.category,
      processed: n.processed,
      failed: n.failed,
      droppedCacheHits: n.droppedCacheHits,
      utilization: n.utilization,
      avgQueueDepth: n.avgQueueDepth,
      maxQueueDepth: n.maxQueueDepth,
      avgLatencyMs: n.avgLatencyMs,
      queueBuffered: n.queueBuffered,
      jobsCompleted: n.jobsCompleted,
    }));
    const bottleneck = [...nodes].filter((n) => n.type !== "client").sort((a, b) => b.utilization - a.utilization)[0] ?? null;

    const explanations: string[] = [];
    if (bottleneck) {
      explanations.push(
        bottleneck.utilization >= 0.5
          ? `${bottleneck.label} (${bottleneck.type}) is the bottleneck at ${(bottleneck.utilization * 100).toFixed(1)}% utilization (max queue ${bottleneck.maxQueueDepth}).`
          : `No component is saturated at this load; the highest utilization is ${bottleneck.label} (${bottleneck.type}) at ${(bottleneck.utilization * 100).toFixed(1)}% (max queue ${bottleneck.maxQueueDepth}). Raise traffic until queues form to find the breaking point.`,
      );
    }
    const topFailure = Object.entries(this.failureReasons).sort((a, b) => b[1] - a[1])[0];
    if (topFailure && this.failed > 0) {
      explanations.push(`${topFailure[1].toLocaleString()} requests failed (${topFailure[0]}).`);
    }
    if (this.retries > 0) explanations.push(`${this.retries.toLocaleString()} retries were issued; watch for retry amplification under timeouts.`);
    if (this.jobsCompleted > 0) explanations.push(`${this.jobsCompleted.toLocaleString()} asynchronous jobs completed.`);
    if (bottleneck && bottleneck.utilization > 0.8) {
      explanations.push("Utilization above ~80% is where queueing delay climbs sharply: adding instances or cutting service time at the bottleneck helps most.");
    }

    const completedBySec = new Map<number, number>();
    for (const t of this.completedTimes) completedBySec.set(Math.floor(t / 1000), (completedBySec.get(Math.floor(t / 1000)) ?? 0) + 1);
    const failedBySec = new Map<number, number>();
    for (const t of this.failedTimes) failedBySec.set(Math.floor(t / 1000), (failedBySec.get(Math.floor(t / 1000)) ?? 0) + 1);
    const totalSec = Math.round(this.durationMs / 1000);
    const series: SeriesPoint[] = [];
    for (let sec = 0; sec < totalSec; sec++) {
      const count = this.latencyCountBySec.get(sec) ?? 0;
      series.push({
        tSec: sec,
        completed: completedBySec.get(sec) ?? 0,
        failed: failedBySec.get(sec) ?? 0,
        avgLatencyMs: count ? (this.latencySumBySec.get(sec) ?? 0) / count : 0,
      });
    }

    const successRate = this.completed + this.failed > 0 ? this.completed / (this.completed + this.failed) : 1;
    return {
      summary: {
        offered: this.offered,
        completed: this.completed,
        failed: this.failed,
        inflight: this.inflight,
        acceptedAsync: this.acceptedAsync,
        jobsCompleted: this.jobsCompleted,
        retries: this.retries,
        abandoned: this.abandonedCompleted,
        successRate,
        meanLatencyMs: stats.mean,
        p50Ms: stats.p50,
        p95Ms: stats.p95,
        p99Ms: stats.p99,
        failureReasons: { ...this.failureReasons },
        bottleneckNodeId: bottleneck?.id ?? null,
        bottleneckLabel: bottleneck?.label ?? null,
        explanations,
      },
      nodes,
      series,
      options: {
        trafficRps: this.trafficRps,
        durationSec: this.durationMs / 1000,
        seed: 0,
        timeoutMs: this.timeoutMs,
        maxRetries: this.maxRetries,
        faults: [...this.faultsByNode.values()].flat(),
      },
    };
  }
}

export function simulateArchitecture(document: WorkspaceDocument, options: SimulateOptions): SimResult {
  const engine = new SimEngine(document, options);
  engine.runToEnd();
  const result = engine.finalize();
  result.options.seed = options.seed;
  return result;
}
