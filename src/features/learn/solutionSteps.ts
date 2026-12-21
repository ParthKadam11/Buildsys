import { diagnoseDangerNodes, type DangerDiagnosis } from "./diagnose";
import { capacityFix, exactFailureFix, loopingWire } from "./exactFix";
import { findBottleneck } from "../../vendor/sim/learn/bottleneck";
import type { SimSnapshot, Topology } from "../../vendor/sim/sim/types";

export type LiveRunStatus = "idle" | "running" | "paused";

export interface ChecklistItem {
  readonly id: "source" | "wired" | "rate" | "running" | "healthy";
  readonly label: string;
  readonly done: boolean;
}

export interface SolutionFix {
  readonly key: string;
  readonly title: string;
  readonly reason: string;
  readonly steps: readonly string[];
  /** Part the Select action opens in the inspector. */
  readonly targetId: string | null;
  readonly canHeal: boolean;
  /** The fix is to start or resume the live run. */
  readonly canPlay: boolean;
  /** The fix is to delete this request wire. */
  readonly wire?: { readonly fromId: string; readonly toId: string };
  /** Informational: the part is working as designed, nothing to fix. */
  readonly onPurpose?: boolean;
}

export interface SolutionsModel {
  readonly checklist: readonly ChecklistItem[];
  /** Every checklist item is done: traffic flows and nothing is red. */
  readonly complete: boolean;
  readonly fixes: readonly SolutionFix[];
}

const SETTLE = "Give traffic a few seconds to settle; this list updates by itself.";

const fixFor = (d: DangerDiagnosis, topology: Topology, snapshot: SimSnapshot): { steps: string[]; targetId: string } => {
  if (d.canHeal) {
    return { steps: ["Press Heal faults to clear the injected fault.", "Give traffic a few seconds to settle; the card turns green again."], targetId: d.targetId };
  }
  const stats = snapshot.nodes[d.targetId];
  const target = topology.nodes.find((n) => n.id === d.targetId);
  const exact = d.key.endsWith(":errors")
    ? exactFailureFix(topology, snapshot, d.nodeId)
    : (d.key.endsWith(":latency") || d.key.endsWith(":gate")) && target && target.kind !== "client" && stats
      ? capacityFix(target, stats)
      : null;
  if (exact) return { steps: [...exact.steps, SETTLE], targetId: exact.targetId };
  return { steps: [d.solution, SETTLE], targetId: d.targetId };
};

/**
 * What stands between the canvas and a complete, all-green flow: a
 * checklist of setup steps, then the fixes for whatever is red. Read from
 * the same snapshot signals as "Find the problem" and the card health.
 */
export function buildSolutions(
  topology: Topology,
  snapshot: SimSnapshot | null,
  status: LiveRunStatus,
): SolutionsModel {
  const sources = topology.nodes.filter((n) => n.kind === "client" || n.kind === "cron");
  const wired = sources.filter((s) => topology.edges.some((e) => !e.control && e.from === s.id));
  const active = wired.filter((s) => s.kind === "cron" || (s.config.rps ?? 0) > 0);
  const running = status === "running";
  const flowing = running && snapshot !== null && snapshot.system.offeredRps > 0;

  const fixes: SolutionFix[] = [];
  let healthy = false;

  if (sources.length === 0) {
    fixes.push({
      key: "setup:source",
      title: topology.nodes.length === 0 ? "The canvas is empty" : "Nothing sends traffic",
      reason: topology.nodes.length === 0 ? "There are no components on the canvas yet." : "No Client or Cron Scheduler generates requests.",
      steps: [
        "Add a Client from the component library.",
        topology.nodes.length === 0
          ? "Add a Server (or API Gateway) for the Client to call."
          : "Place it next to the component your users call first.",
        "Drag a wire from the Client to that component.",
      ],
      targetId: null, canHeal: false, canPlay: false,
    });
  } else if (wired.length === 0) {
    const src = sources[0]!;
    fixes.push({
      key: "setup:wired",
      title: `${src.label} is not connected`,
      reason: `${src.label} has no outgoing wire, so its requests have nowhere to go.`,
      steps: [`Drag a wire from ${src.label} to the first component it calls, such as a Server or API Gateway.`],
      targetId: src.id, canHeal: false, canPlay: false,
    });
  } else if (active.length === 0) {
    const src = wired[0]!;
    fixes.push({
      key: "setup:rate",
      title: "Traffic is set to zero",
      reason: `${src.label} sends 0 requests per second.`,
      steps: ["Raise the traffic slider in the top bar above 0."],
      targetId: src.id, canHeal: false, canPlay: false,
    });
  } else if (!running) {
    fixes.push({
      key: "setup:running",
      title: status === "paused" ? "The live run is paused" : "The live run has not started",
      reason: "Everything is wired. Start traffic to see how the system holds up.",
      steps: [status === "paused" ? "Resume the live simulation." : "Play the live simulation."],
      targetId: null, canHeal: false, canPlay: true,
    });
  } else if (flowing && snapshot) {
    const verdict = findBottleneck(topology, snapshot);
    const bottleneckId = verdict.kind === "problem" || verdict.kind === "on-purpose" ? verdict.nodeId : null;
    // Several red cards often share one cause (a client failing because its
    // server is); show that cause once, under the first card it explains.
    const shown = new Set<string>();
    for (const d of diagnoseDangerNodes(topology, snapshot, { bottleneckId })) {
      const fix = fixFor(d, topology, snapshot);
      const signature = fix.steps.join("\n");
      if (shown.has(signature)) continue;
      shown.add(signature);
      fixes.push({
        key: d.key,
        title: `${d.label} needs attention`,
        reason: `${d.label} ${d.reason}.`,
        steps: fix.steps,
        targetId: fix.targetId, canHeal: d.canHeal, canPlay: false,
      });
    }
    const loop = fixes.length > 0 ? loopingWire(topology) : null;
    if (loop) {
      fixes.unshift({
        key: `loop:${loop.from.id}:${loop.to.id}`,
        title: `Requests loop back into ${loop.to.label}`,
        reason: `The wire from ${loop.from.label} to ${loop.to.label} sends requests back into a path they already passed through, so they circle until the hop limit drops them.`,
        steps: [`Delete the wire from ${loop.from.label} to ${loop.to.label} (the button below, or click the wire and press Delete).`, SETTLE],
        targetId: loop.from.id, canHeal: false, canPlay: false,
        wire: { fromId: loop.from.id, toId: loop.to.id },
      });
    }
    const bottleneck = verdict.kind === "problem" ? topology.nodes.find((n) => n.id === verdict.nodeId) : undefined;
    const bottleneckStats = bottleneck ? snapshot.nodes[bottleneck.id] : undefined;
    if (fixes.length === 0 && verdict.kind === "problem" && bottleneck && bottleneckStats) {
      fixes.push({
        key: `bottleneck:${verdict.nodeId}`,
        title: `${bottleneck.label} is holding things back`,
        reason: verdict.text,
        steps: [...capacityFix(bottleneck, bottleneckStats).steps, SETTLE],
        targetId: verdict.nodeId, canHeal: false, canPlay: false,
      });
    }
    healthy = fixes.length === 0;
    if (healthy && verdict.kind === "on-purpose") {
      const name = topology.nodes.find((n) => n.id === verdict.nodeId)?.label ?? "A gate";
      fixes.push({
        key: `on-purpose:${verdict.nodeId}`,
        title: `${name} is refusing some work on purpose`,
        reason: verdict.text,
        steps: [`Nothing to fix. To let more through, select ${name} and raise its limit.`],
        targetId: verdict.nodeId, canHeal: false, canPlay: false, onPurpose: true,
      });
    }
  }

  const checklist: ChecklistItem[] = [
    { id: "source", label: "Add a traffic source (Client or Cron Scheduler)", done: sources.length > 0 },
    { id: "wired", label: "Wire the source into your system", done: wired.length > 0 },
    { id: "rate", label: "Set traffic above 0 requests per second", done: active.length > 0 },
    { id: "running", label: "Play the live simulation", done: running },
    { id: "healthy", label: "Get every component green", done: healthy },
  ];
  return { checklist, complete: checklist.every((c) => c.done), fixes };
}
