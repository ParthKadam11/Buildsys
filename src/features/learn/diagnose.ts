"use client";

/**
 * Why a component is red, in one sentence plus the fix to go do.
 *
 * A danger-painted card (health dot + meter) must never be unexplained:
 * this reads the same snapshot signals the Canvas readout health uses -
 * active faults, error share, refusal/drop shares, hard down states,
 * latency - and returns one diagnosis per danger node, worst first.
 * "What happened" narrates entries into danger from this list, and
 * "Find the problem" answers from it before falling back to the
 * bottleneck judge, so a red card always has a defined problem and a
 * named next step in the UI (heal faults, or select the part).
 *
 * Saturation alone is never a diagnosis: load caps at warn in the
 * readout health, so busy-but-succeeding components are absent here.
 */

import { formatMs, formatPct, formatRate } from "../../vendor/sim/components/format";
import type { ActiveFailure, NodeKind, SimSnapshot, Topology } from "../../vendor/sim/sim/types";

export interface DangerDiagnosis {
  readonly nodeId: string;
  readonly label: string;
  /** Clause after the label, e.g. "is failing 25% of requests". */
  readonly reason: string;
  /** The concrete next step in the UI. */
  readonly solution: string;
  /** Where the Select action lands (may differ for client latency). */
  readonly targetId: string;
  /** True when healing faults is the fix (a fault is active). */
  readonly canHeal: boolean;
  /** Stable category key for transition dedup. */
  readonly key: string;
  /** Sort weight: lower is more urgent. */
  readonly priority: number;
  /** Impact share 0..1 when the diagnosis is share-based. */
  readonly share: number;
}

function faultClause(f: ActiveFailure): string {
  switch (f.kind) {
    case "crash":
      return "is down (crashed)";
    case "crash-instance":
      return "has lost a machine";
    case "restart":
      return "is restarting";
    case "pause":
      return "is stalled";
    case "slow":
      return `has slowed down ${f.factor ? `x${Math.round(f.factor * 10) / 10}` : ""}`.trim();
    case "errors":
      return `is failing ${formatPct(f.rate ?? 0)} of its requests (injected errors)`;
    case "partition":
      return "has been cut off from its links";
    default:
      return "has an active fault";
  }
}

/** Impact share of bad over bad+good; 0 when there is no flow to judge. */
function shareOf(bad: number, good: number): number {
  const b = Math.max(0, bad);
  const d = b + Math.max(0, good);
  return d > 0 ? b / d : 0;
}

export interface DiagnoseOptions {
  /** Feeder backlog per node id (for pull-based consumers). */
  readonly backlogs?: ReadonlyMap<string, number>;
  /** Bottleneck node to point client-latency fixes at, when known. */
  readonly bottleneckId?: string | null;
}

export function diagnoseDangerNodes(
  topology: Topology,
  snapshot: SimSnapshot,
  opts: DiagnoseOptions = {},
): DangerDiagnosis[] {
  const out: DangerDiagnosis[] = [];
  const faults = new Map<string, ActiveFailure>(snapshot.activeFailures.map((f) => [f.nodeId, f]));
  const anyFault = faults.size > 0;
  const labelOf = (id: string) => topology.nodes.find((n) => n.id === id)?.label ?? "A part";

  const push = (d: Omit<DangerDiagnosis, "canHeal"> & { canHeal?: boolean }) => {
    out.push({ canHeal: anyFault, ...d });
  };

  for (const node of topology.nodes) {
    const s = snapshot.nodes[node.id];
    if (!s) continue;
    const label = node.label;
    const kind: NodeKind = node.kind;
    const err = s.errorRate ?? 0;

    // Share-based diagnoses need settled flow to judge: in the first
    // snapshots the windowed rates are a handful of requests, and a
    // startup spike would narrate a problem that was never real. Hard
    // facts (faults, fit, open states below) are exempt - they are not
    // estimates.
    const settled = (s.totalCompleted ?? 0) + (s.totalFailed ?? 0) >= 20;

    const fault = faults.get(node.id);
    if (fault) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: faultClause(fault),
        solution: `Heal faults to bring ${label} back.`,
        key: `${node.id}:fault:${fault.kind}`,
        priority: 0, share: 1, canHeal: true,
      });
      continue;
    }

    if (kind === "inference" && s.fitsOnGpus === false) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: "does not fit on the selected GPUs",
        solution: `Select ${label} and reduce precision or model size, or pick a larger GPU tier.`,
        key: `${node.id}:fits`, priority: 1, share: 1,
      });
      continue;
    }

    if (kind === "breaker" && s.breakerState === "open") {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: "has its circuit open and is refusing calls while its downstream fails",
        solution: anyFault ? `Heal the downstream fault, or select ${label} to inspect it.` : `Select ${label} to inspect the failing downstream.`,
        key: `${node.id}:breaker-open`, priority: 2, share: 1,
      });
      continue;
    }
    if (kind === "sidecar" && s.breakerState === "open") {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: "has ejected its upstream and is refusing calls",
        solution: anyFault ? `Heal the upstream fault, or select ${label} to inspect it.` : `Select ${label} to inspect the failing upstream.`,
        key: `${node.id}:sidecar-open`, priority: 2, share: 1,
      });
      continue;
    }
    if (kind === "region" && (s.failingOver === true || (s.regionsHealthy ?? 1) === 0)) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: s.failingOver === true ? "is failing over between regions" : "has no healthy region left",
        solution: `Select ${label} to inspect region health.`,
        key: `${node.id}:region`, priority: 2, share: 1,
      });
      continue;
    }
    if (kind === "transcoder" && s.utilization >= 0.999 && (opts.backlogs?.get(node.id) ?? 0) > 0) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: "is stuck at full capacity with work piling up behind it",
        solution: `Select ${label} to add capacity, or cut the ingest rate.`,
        key: `${node.id}:stuck`, priority: 2, share: 1,
      });
      continue;
    }

    if (kind === "guardrail" && (s.fprMeasured ?? 0) > 0.2) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: `is falsely blocking ${formatPct(s.fprMeasured ?? 0)} of good traffic`,
        solution: `Select ${label} to tighten detection, or staff the review queue for the false positives.`,
        key: `${node.id}:fpr`, priority: 3, share: s.fprMeasured ?? 0,
      });
      continue;
    }
    // leakRate is the share of requests leaking any entity; judge the detector
    // on its per-entity miss rate, the same threshold the canvas card turns red at.
    const leak = s.leakRate ?? 0;
    const entities = Math.max(1, node.config?.entitiesPerRequest ?? 2);
    const missed = 1 - Math.pow(Math.max(0, 1 - leak), 1 / entities);
    if (kind === "redactor" && missed > 0.25) {
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: `misses ${formatPct(missed)} of entities, so ${formatPct(leak)} of requests leak`,
        solution: `Select ${label} and raise detection recall.`,
        key: `${node.id}:leak`, priority: 3, share: s.leakRate ?? 0,
      });
      continue;
    }

    // Impact shares: the same bad/good pairs the readout health uses.
    const impact: { bad: number; good: number; verb: string; noun: string } | null =
      kind === "objectstore" ? { bad: s.slowdownRate ?? 0, good: s.throughput, verb: "is refusing", noun: "slowdowns" }
      : kind === "coldstorage" ? { bad: s.throttledRate ?? 0, good: s.throughput, verb: "is refusing quota-excess restores", noun: "refusals" }
      : kind === "websocket" ? { bad: s.connectionRejectRate ?? 0, good: s.connectRate ?? 0, verb: "is refusing new connections", noun: "refusals" }
      : kind === "lambda" ? { bad: s.throttledRate ?? 0, good: s.throughput, verb: "is throttling calls", noun: "throttles" }
      : kind === "bulkhead" ? { bad: s.bulkheadRejectedRate ?? 0, good: s.throughput, verb: "is refusing calls past its pool", noun: "refusals" }
      : kind === "streambroker" ? { bad: s.retentionDropRate ?? 0, good: s.deliveryRate ?? 0, verb: "is expiring undelivered messages", noun: "drops" }
      : kind === "retryqueue" ? { bad: s.deadLetterRate ?? 0, good: s.deliveredRate ?? 0, verb: "is dead-lettering messages", noun: "dead letters" }
      : kind === "writebehind" ? { bad: s.flushFailRate ?? 0, good: s.flushedRate ?? 0, verb: "is failing to flush writes", noun: "flush failures" }
      : kind === "loadshedder" ? { bad: s.highSheddedRate ?? 0, good: s.highAdmittedRate ?? 0, verb: "is shedding high-priority work", noun: "high-priority cuts" }
      : null;
    if (settled && impact && impact.bad > 0) {
      const share = shareOf(impact.bad, impact.good);
      if (share >= 0.1) {
        push({
          nodeId: node.id, label, targetId: node.id,
          reason: `${impact.verb} - ${formatRate(impact.bad)}/s (${formatPct(share)} of its flow)`,
          solution: `Select ${label} to raise its capacity or limit, or cut the offered load.`,
          key: `${node.id}:impact:${impact.noun}`,
          priority: 4, share,
        });
        continue;
      }
    }

    // Majority-refused gates: refusing more than admitting.
    if (settled && (kind === "ratelimiter" || kind === "apigateway") && (s.throttledRate ?? 0) > 0 && (s.throttledRate ?? 0) >= (s.admittedRate ?? 0)) {
      const bad = s.throttledRate ?? 0;
      push({
        nodeId: node.id, label, targetId: node.id,
        reason: `is refusing ${formatRate(bad)}/s - more than it admits`,
        solution: `Select ${label} to raise its allowed rate, or cut the offered load.`,
        key: `${node.id}:gate`,
        priority: 5, share: shareOf(bad, s.admittedRate ?? 0),
      });
      continue;
    }

    if (settled && err >= 0.1) {
      push({
        nodeId: node.id, label, targetId: kind === "client" && opts.bottleneckId ? opts.bottleneckId : node.id,
        reason: `is failing ${formatPct(err)} of requests`,
        solution: kind === "client"
          ? `Select ${labelOf(opts.bottleneckId ?? node.id)} to find where its calls are dying.`
          : `Select ${label} to find why its calls are failing - downstream, timeout, or its own error setting.`,
        key: `${node.id}:errors`,
        priority: 6, share: err,
      });
      continue;
    }

    // Healthy LLM topologies routinely take >1s per response by design;
    // only flag client p99 >= 1s as a danger when no inference node is in
    // the topology (or a concrete bottleneck was identified).
    const hasInference = topology.nodes.some((n) => n.kind === "inference");
    if (settled && kind === "client" && s.p99 >= 1000 && s.throughput > 0 && (!hasInference || opts.bottleneckId)) {
      const targetId = opts.bottleneckId ?? node.id;
      push({
        nodeId: node.id, label, targetId,
        reason: `sees requests taking ${formatMs(s.p99)} at p99`,
        solution: targetId !== node.id
          ? `Select ${labelOf(targetId)} - that is where requests are waiting.`
          : `Select ${label} to inspect its timeout and the load it offers.`,
        key: `${node.id}:latency`,
        priority: 7, share: 0,
      });
    }
  }

  return out.sort((a, b) => a.priority - b.priority || b.share - a.share);
}

/** One-line narration for the timeline: "Inference: is down (crashed)". */
export function diagnosisLine(d: DangerDiagnosis): string {
  return `${d.label}: ${d.reason}.`;
}
