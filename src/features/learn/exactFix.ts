import { formatMs, formatPct, formatRate } from "../../vendor/sim/components/format";
import type { NodeStats, SimNode, SimSnapshot, Topology } from "../../vendor/sim/sim/types";
import { supportsReplicas } from "../../lib/sim/topology";

/**
 * Exact settings changes for a red component: follows its failures down the
 * wires to the part that causes them and names the Inspector field, its
 * current value and the value to set, computed from the live snapshot.
 */

export interface FixStep {
  /** One field change or one action. */
  readonly text: string;
  /** Where the step's numbers come from. */
  readonly detail?: string;
}

export interface ExactFix {
  /** Measured causes, worded as observations rather than actions. */
  readonly findings: readonly string[];
  readonly steps: readonly FixStep[];
  /** The part whose settings the first step changes. */
  readonly targetId: string;
}

/** Assumption: size fleets to run near 70% busy, leaving headroom for bursts. */
const TARGET_BUSY = 0.7;
/** Ignore causes smaller than this share of a node's arrivals. */
const MIN_SHARE = 0.05;
const MAX_DEPTH = 6;
const MAX_REPLICAS = 100;
const MAX_SLOTS = 4096;
const MAX_TIMEOUT_MS = 5000;

interface Ctx {
  readonly topology: Topology;
  readonly snapshot: SimSnapshot;
  readonly faulted: ReadonlySet<string>;
}

interface Cause {
  readonly share: number;
  readonly fix: ExactFix;
}

const nodeOf = (ctx: Ctx, id: string): SimNode | undefined => ctx.topology.nodes.find((n) => n.id === id);

const children = (ctx: Ctx, id: string): SimNode[] =>
  ctx.topology.edges
    .filter((e) => !e.control && e.from === id)
    .map((e) => nodeOf(ctx, e.to))
    .filter((n): n is SimNode => n !== undefined);

const slotsOf = (node: SimNode): { instances: number; capacity: number } => ({
  instances: Math.max(1, node.config.instances ?? 1),
  capacity: Math.max(1, node.config.capacity),
});

function saturated(node: SimNode, s: NodeStats): boolean {
  if (s.utilization >= 0.85 || s.shedRate > 0) return true;
  const { instances, capacity } = slotsOf(node);
  return s.inFlight + (s.waitingOnDownstream ?? 0) >= instances * capacity * 0.95;
}

/** Field change that gives `node` enough capacity or headroom for the traffic it is offered. */
export function capacityFix(node: SimNode, s: NodeStats, ctx?: Ctx): ExactFix {
  const arrival = s.arrivalRate;

  if (node.kind === "ratelimiter" || node.kind === "apigateway" || node.kind === "loadshedder") {
    const current = node.config.rateLimitRps ?? 0;
    const next = Math.max(current + 10, Math.ceil((arrival * 1.1) / 10) * 10);
    const unlimitedHint = node.kind === "ratelimiter" ? "" : " (or set it to 0 for no limit)";
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Allowed rate from ${current} to ${next} rps${unlimitedHint}.`,
          detail: `It is offered ${formatRate(arrival)}; replicas do not add rate-limit tokens.`,
        },
      ],
    };
  }

  if (node.kind === "websocket") {
    const perConn = Math.max(1, Math.floor(node.config.messagesPerConnection ?? 1));
    const holdSec = (node.config.connectionMs ?? 30_000) / 1000;
    const maxConn = Math.max(1, s.maxConnections ?? node.config.capacity);
    const { instances } = slotsOf(node);
    const neededConn = Math.ceil((arrival / perConn) * holdSec / TARGET_BUSY);
    const perInst = Math.max(1, Math.floor(maxConn / instances));
    const nextReplicas = Math.min(MAX_REPLICAS, Math.max(instances + 1, Math.ceil(neededConn / perInst)));
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Replicas from ${instances} to ${nextReplicas}, or raise Messages per connection (now ${perConn}).`,
          detail: `Open connections settle near rps ÷ ${perConn} × ${holdSec}s (~${neededConn} slots needed for 70% busy).`,
        },
      ],
    };
  }

  if (node.kind === "inference") {
    if (s.fitsOnGpus === false) {
      return {
        targetId: node.id,
        findings: [`${node.label}'s model weights do not fit on the selected GPUs.`],
        steps: [{ text: `Select ${node.label} and lower precision, pick a smaller model, or increase GPUs per replica.` }],
      };
    }
    const { instances } = slotsOf(node);
    const kv = Math.max(s.kvOccupancy ?? 0, s.utilization);
    const nextReplicas = Math.min(
      MAX_REPLICAS,
      Math.max(instances + 1, Math.ceil((instances * Math.max(kv, 0.85)) / TARGET_BUSY)),
    );
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Replicas from ${instances} to ${nextReplicas} (or raise KV pool size).`,
          detail: `KV cache is ${formatPct(kv)} full; each replica adds its own GPU and KV pool.`,
        },
      ],
    };
  }

  if (node.kind === "shard") {
    const shards = Math.max(1, Math.floor(node.config.shardCount ?? 4));
    const hot = s.maxShardUtilization ?? 0;
    if (hot >= 0.85 && hot > 2 * s.utilization) {
      const cap = Math.max(1, Math.floor(node.config.shardCapacity ?? 4));
      const nextCap = Math.min(MAX_SLOTS, Math.max(cap + 2, Math.ceil((cap * hot) / TARGET_BUSY)));
      return {
        targetId: node.id,
        findings: [`One shard on ${node.label} is ${formatPct(hot)} busy while the cluster averages ${formatPct(s.utilization)} (hot-key skew).`],
        steps: [
          {
            text: `Select ${node.label} and set Shard capacity from ${cap} to ${nextCap}, or add a Cache in front.`,
            detail: `Adding more shards (now ${shards}) does not split a hot key.`,
          },
        ],
      };
    }
    const nextShards = Math.max(shards + 1, Math.ceil((shards * Math.max(s.utilization, 0.85)) / TARGET_BUSY));
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Shards from ${shards} to ${nextShards}.`,
          detail: `A sharded store scales by shard count or shard capacity, not replicas.`,
        },
      ],
    };
  }

  if (node.kind === "db" && (s.lockWaitMs ?? 0) > 0.25 * Math.max(1, s.p50)) {
    const { instances } = slotsOf(node);
    return {
      targetId: node.id,
      findings: [`Writes on ${node.label} wait ~${formatMs(s.lockWaitMs ?? 0)} on the write lock.`],
      steps: [
        {
          text: `Reduce writes to ${node.label} (add a Cache or batch writes) or replace it with a Sharded Database.`,
          detail: `Replicas (now ${instances}) add read slots but no write throughput under lock contention.`,
        },
      ],
    };
  }

  if (node.kind === "lambda") {
    const current = Math.max(1, Math.floor(node.config.maxConcurrency ?? 10));
    const holdS = Math.max(node.config.serviceMs / 1000, s.p50 / 1000);
    const next = Math.min(MAX_SLOTS, Math.max(current + 5, Math.ceil((arrival * holdS) / TARGET_BUSY)));
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Max concurrency from ${current} to ${next}.`,
          detail: `It is offered ${formatRate(arrival)} and needs ~${next} concurrent executions for 70% busy.`,
        },
      ],
    };
  }

  if (node.kind === "bulkhead") {
    const current = Math.max(1, Math.floor(node.config.capacity));
    const next = Math.min(MAX_SLOTS, Math.max(current + 4, Math.ceil(current * 1.5)));
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Slots per instance from ${current} to ${next}.`,
          detail: `Calls are being rejected past its ${current}-slot bulkhead pool.`,
        },
      ],
    };
  }

  if (node.kind === "kvcache") {
    const { instances } = slotsOf(node);
    return {
      targetId: node.id,
      findings: [],
      steps: [
        {
          text: `Select ${node.label} and set Replicas from ${instances} to ${Math.min(MAX_REPLICAS, instances + 1)} or raise Max blocks.`,
          detail: `Its KV block pool is full at ${formatRate(arrival)}.`,
        },
      ],
    };
  }

  if ((node.kind === "queue" || node.kind === "streambroker" || node.kind === "retryqueue") && ctx) {
    const consumers = children(ctx, node.id);
    if (consumers.length === 0) {
      return {
        targetId: node.id,
        findings: [`Nothing consumes ${node.label}.`],
        steps: [{ text: `Connect a Worker to ${node.label} so buffered messages can drain.` }],
      };
    }
    const consumer = consumers[0]!;
    const cStats = ctx.snapshot.nodes[consumer.id];
    if (cStats) {
      const deeper = rootFix(ctx, consumer, 1, new Set([node.id]));
      if (deeper) {
        return {
          ...deeper,
          findings: [`${node.label} is backing up because ${consumer.label} cannot drain it fast enough.`, ...deeper.findings],
        };
      }
      const cFix = capacityFix(consumer, cStats, ctx);
      return {
        ...cFix,
        findings: [`${node.label} is backing up because ${consumer.label} cannot drain it fast enough.`, ...cFix.findings],
      };
    }
  }

  const { instances, capacity } = slotsOf(node);
  const taken = s.inFlight + (s.waitingOnDownstream ?? 0);
  const ownS = Math.max(0, node.config.serviceMs) / 1000;
  // Little's law: measured slot-seconds per completed request, never below
  // its own work time.
  const holdS = Math.max(ownS, taken > 0 && s.throughput > 0 ? taken / s.throughput : ownS);
  const needed = Math.max(1, Math.ceil((arrival * holdS) / TARGET_BUSY));
  const why = `It is offered ${formatRate(arrival)} and each request holds a slot for about ${formatMs(holdS * 1000)}, so it needs about ${needed} slots to run near 70% busy.`;

  if (supportsReplicas(node.kind) && node.kind !== "replica") {
    let replicas = Math.max(instances + 1, Math.ceil(needed / capacity));
    let slots = capacity;
    if (replicas > MAX_REPLICAS) {
      replicas = MAX_REPLICAS;
      slots = Math.min(MAX_SLOTS, Math.ceil(needed / MAX_REPLICAS));
    }
    const steps: FixStep[] = [{ text: `Select ${node.label} and set Replicas from ${instances} to ${replicas}.`, detail: why }];
    if (slots !== capacity) steps.push({ text: `Also set Slots per instance on ${node.label} from ${capacity} to ${slots}.` });
    return { targetId: node.id, findings: [], steps };
  }
  const slots = Math.min(MAX_SLOTS, Math.max(capacity + 1, Math.ceil(needed / instances)));
  return {
    targetId: node.id,
    findings: [],
    steps: [{ text: `Select ${node.label} and set Slots per instance from ${capacity} to ${slots}.`, detail: why }],
  };
}

function timeoutFix(caller: SimNode, slow: SimNode, slowStats: NodeStats): ExactFix {
  const current = caller.config.timeoutMs;
  const next = Math.min(MAX_TIMEOUT_MS, Math.max(current + 50, Math.ceil((slowStats.p99 * 1.5) / 50) * 50));
  return {
    targetId: caller.id,
    findings: [],
    steps: [{ text: `Select ${caller.label} and set Timeout from ${current} ms to ${next} ms.`, detail: `${slow.label} answers in ${formatMs(slowStats.p99)} at p99, so ${caller.label} gives up too early.` }],
  };
}

/**
 * Nearest failing part downstream. A pass-through (proxy, load balancer)
 * hands its callee's refusals straight back without failing itself, so the
 * search walks past healthy hops instead of stopping at the first one.
 */
function failingBelow(ctx: Ctx, id: string, seen: ReadonlySet<string>): { k: SimNode; err: number } | undefined {
  const visited = new Set<string>([id]);
  let frontier = [id];
  while (frontier.length > 0) {
    const level = frontier.flatMap((f) => children(ctx, f)).filter((k) => !visited.has(k.id));
    level.forEach((k) => visited.add(k.id));
    const hits = level
      .filter((k) => !seen.has(k.id))
      .map((k) => ({ k, err: ctx.snapshot.nodes[k.id]?.errorRate ?? 0 }))
      .filter(({ err }) => err >= MIN_SHARE)
      .sort((a, b) => b.err - a.err);
    if (hits[0]) return hits[0];
    frontier = level.map((k) => k.id);
  }
  return undefined;
}

function causesFor(ctx: Ctx, node: SimNode, depth: number, seen: Set<string>): Cause[] {
  const s = ctx.snapshot.nodes[node.id];
  if (!s || seen.has(node.id) || depth > MAX_DEPTH) return [];
  seen.add(node.id);
  if (ctx.faulted.has(node.id)) {
    return [{ share: 1, fix: { targetId: node.id, findings: [`${node.label} has an injected fault.`], steps: [{ text: "Press Heal faults." }] } }];
  }

  const arrival = Math.max(s.arrivalRate, 1e-9);
  const causes: Cause[] = [];

  if (node.kind === "inference" && s.fitsOnGpus === false) {
    return [{ share: 1, fix: capacityFix(node, s, ctx) }];
  }

  // An open circuit breaker is a symptom of its failing downstream: trace past it.
  if ((node.kind === "breaker" || node.kind === "sidecar") && s.breakerState === "open") {
    const failing = failingBelow(ctx, node.id, seen);
    if (failing) {
      const deeper = rootFix(ctx, failing.k, depth + 1, seen);
      if (deeper) {
        return [{ share: 1, fix: { ...deeper, findings: [`${node.label} opened because ${failing.k.label} is failing.`, ...deeper.findings] } }];
      }
    }
    const firstKid = children(ctx, node.id)[0];
    if (firstKid && ctx.snapshot.nodes[firstKid.id]) {
      const deeper = rootFix(ctx, firstKid, depth + 1, seen) ?? capacityFix(firstKid, ctx.snapshot.nodes[firstKid.id]!, ctx);
      return [{ share: 1, fix: { ...deeper, findings: [`${node.label} opened to protect ${firstKid.label}.`, ...deeper.findings] } }];
    }
  }

  // Explicit gate/pool refusals (rate limits, websocket table, lambda, bulkhead, load shedder).
  const gateRefused =
    (s.throttledRate ?? 0) +
    (s.connectionRejectRate ?? 0) +
    (s.bulkheadRejectedRate ?? 0) +
    (s.highSheddedRate ?? 0) +
    (s.retentionDropRate ?? 0);
  const gateShare = gateRefused / arrival;
  if (gateShare >= MIN_SHARE) {
    causes.push({ share: gateShare, fix: capacityFix(node, s, ctx) });
  }

  // A client has no line of its own: its sheds are its callee's, passed back.
  const isClient = node.kind === "client";
  const shedShare = isClient ? 0 : s.shedRate / arrival;
  if (shedShare >= MIN_SHARE) {
    const fix = capacityFix(node, s, ctx);
    causes.push({
      share: shedShare,
      fix: { ...fix, findings: [`${node.label} turns away ${formatPct(shedShare)} of its requests because its line is full.`, ...fix.findings] },
    });
  }

  const kids = children(ctx, node.id).filter((k) => ctx.snapshot.nodes[k.id]);
  const timeoutShare = s.timeoutRate / arrival;
  if (timeoutShare >= MIN_SHARE && node.config.timeoutMs > 0 && kids.length > 0) {
    const slow = kids.reduce((a, b) => (ctx.snapshot.nodes[b.id]!.p99 > ctx.snapshot.nodes[a.id]!.p99 ? b : a));
    const slowStats = ctx.snapshot.nodes[slow.id]!;
    if (saturated(slow, slowStats)) {
      const deeper = rootFix(ctx, slow, depth + 1, seen) ?? capacityFix(slow, slowStats, ctx);
      const retrySteps: FixStep[] =
        (node.config.retries ?? 0) > 0
          ? [{ text: `Lower Retries on ${node.label} (now ${node.config.retries}) to stop amplifying load on ${slow.label}.` }]
          : [];
      causes.push({
        share: timeoutShare,
        fix: { ...deeper, steps: [...deeper.steps, ...retrySteps] },
      });
    } else {
      causes.push({ share: timeoutShare, fix: timeoutFix(node, slow, slowStats) });
    }
  }

  const failing = failingBelow(ctx, node.id, seen);
  if (failing) {
    const deeper = rootFix(ctx, failing.k, depth + 1, seen);
    if (deeper) causes.push({ share: failing.err, fix: deeper });
  }

  const own = node.config.errorRate ?? 0;
  if (own >= 0.01) {
    causes.push({
      share: own,
      fix: { targetId: node.id, findings: [], steps: [{ text: `Select ${node.label} and set Random errors from ${Math.round(own * 100)}% to 0%.` }] },
    });
  }

  if (causes.length === 0 && !isClient && saturated(node, s) && s.errorRate >= MIN_SHARE) {
    causes.push({ share: s.errorRate, fix: capacityFix(node, s, ctx) });
  }
  return causes.sort((a, b) => b.share - a.share);
}

function rootFix(ctx: Ctx, node: SimNode, depth: number, seen: Set<string>): ExactFix | null {
  const causes = causesFor(ctx, node, depth, seen);
  if (causes.length === 0) return null;
  const findings: string[] = [];
  const steps: FixStep[] = [];
  for (const c of causes) {
    for (const f of c.fix.findings) if (!findings.includes(f)) findings.push(f);
    for (const step of c.fix.steps) if (!steps.some((s) => s.text === step.text)) steps.push(step);
  }
  return { targetId: causes[0]!.fix.targetId, findings, steps };
}

/**
 * A request-path wire that leads back into the path that reached it. A
 * request sent around it re-enters components it already passed through,
 * so it loops until the hop limit drops it, failing the original call.
 */
export function loopingWire(topology: Topology): { from: SimNode; to: SimNode } | null {
  const out = new Map<string, string[]>();
  for (const e of topology.edges) if (!e.control) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const byId = new Map(topology.nodes.map((n) => [n.id, n]));
  const state = new Map<string, 1 | 2>();
  let found: { from: SimNode; to: SimNode } | null = null;
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const next of out.get(id) ?? []) {
      if (found) return;
      const st = state.get(next);
      if (st === 1) {
        const from = byId.get(id);
        const to = byId.get(next);
        if (from && to) found = { from, to };
        return;
      }
      if (st === undefined) visit(next);
    }
    state.set(id, 2);
  };
  const roots = topology.nodes.filter((n) => n.kind === "client" || n.kind === "cron");
  for (const n of [...roots, ...topology.nodes]) if (!found && !state.has(n.id)) visit(n.id);
  return found;
}

/** Exact field changes that stop `nodeId` failing, or null when no cause is measurable. */
export function exactFailureFix(topology: Topology, snapshot: SimSnapshot, nodeId: string): ExactFix | null {
  const node = topology.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const ctx: Ctx = { topology, snapshot, faulted: new Set(snapshot.activeFailures.map((f) => f.nodeId)) };
  return rootFix(ctx, node, 0, new Set());
}
