import { diagnoseDangerNodes, type DangerDiagnosis } from "./diagnose";
import { capacityFix, exactFailureFix, loopingWire, type ExactFix, type FixStep } from "./exactFix";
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
  /** Measured causes behind the reason. */
  readonly findings: readonly string[];
  readonly steps: readonly FixStep[];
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

const fixFor = (d: DangerDiagnosis, topology: Topology, snapshot: SimSnapshot): ExactFix => {
  if (d.canHeal) {
    return { findings: [], steps: [{ text: "Press Heal faults to clear the injected fault." }], targetId: d.targetId };
  }
  const stats = snapshot.nodes[d.targetId];
  const target = topology.nodes.find((n) => n.id === d.targetId);
  const traceKeys = [":errors", ":breaker-open", ":sidecar-open", ":gate", ":fits"];
  const shouldTrace = traceKeys.some((k) => d.key.endsWith(k)) || d.key.includes(":impact:");
  const exact = shouldTrace
    ? exactFailureFix(topology, snapshot, d.nodeId)
    : d.key.endsWith(":latency") && target && target.kind !== "client" && stats
      ? capacityFix(target, stats)
      : null;
  return exact ?? { findings: [], steps: [{ text: d.solution }], targetId: d.targetId };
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
      findings: [],
      steps: [
        { text: "Add a Client from the component library." },
        { text: topology.nodes.length === 0
          ? "Add a Server (or API Gateway) for the Client to call."
          : "Place it next to the component your users call first." },
        { text: "Drag a wire from the Client to that component." },
      ],
      targetId: null, canHeal: false, canPlay: false,
    });
  } else if (wired.length === 0) {
    const src = sources[0]!;
    fixes.push({
      key: "setup:wired",
      title: `${src.label} is not connected`,
      reason: `${src.label} has no outgoing wire, so its requests have nowhere to go.`,
      findings: [],
      steps: [{ text: `Drag a wire from ${src.label} to the first component it calls, such as a Server or API Gateway.` }],
      targetId: src.id, canHeal: false, canPlay: false,
    });
  } else if (active.length === 0) {
    const src = wired[0]!;
    fixes.push({
      key: "setup:rate",
      title: "Traffic is set to zero",
      reason: `${src.label} sends 0 requests per second.`,
      findings: [],
      steps: [{ text: "Raise the traffic slider in the top bar above 0." }],
      targetId: src.id, canHeal: false, canPlay: false,
    });
  } else if (!running) {
    fixes.push({
      key: "setup:running",
      title: status === "paused" ? "The live run is paused" : "The live run has not started",
      reason: "Everything is wired. Start traffic to see how the system holds up.",
      findings: [],
      steps: [],
      targetId: null, canHeal: false, canPlay: true,
    });
  } else if (flowing && snapshot) {
    const verdict = findBottleneck(topology, snapshot);
    const bottleneckId = verdict.kind === "problem" || verdict.kind === "on-purpose" ? verdict.nodeId : null;
    // Several red cards often share one cause (a client failing because its
    // server is); show that cause once. Cards are titled and ordered by
    // canvas order, not diagnosis order, so they hold still between samples.
    const groups = new Map<string, { fix: ExactFix; members: DangerDiagnosis[] }>();
    for (const d of diagnoseDangerNodes(topology, snapshot, { bottleneckId })) {
      const fix = fixFor(d, topology, snapshot);
      const signature = fix.steps.map((s) => s.text).join("\n");
      const group = groups.get(signature);
      if (group) group.members.push(d);
      else groups.set(signature, { fix, members: [d] });
    }
    const order = new Map(topology.nodes.map((n, i) => [n.id, i]));
    const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;
    const cards = [...groups.values()].map(({ fix, members }) => {
      const sorted = [...members].sort((a, b) => rank(a.nodeId) - rank(b.nodeId));
      return { fix, members: sorted, lead: sorted.find((m) => m.nodeId === fix.targetId) ?? sorted[0]! };
    });
    cards.sort((a, b) => rank(a.lead.nodeId) - rank(b.lead.nodeId));
    for (const { fix, members, lead } of cards) {
      fixes.push({
        key: lead.key,
        title: `${lead.label} needs attention`,
        // A measured cause on the target says more than its generic symptom line.
        reason: members
          .filter((m) => fix.findings.length === 0 || m.nodeId !== fix.targetId)
          .map((m) => `${m.label} ${m.reason}.`)
          .join(" "),
        findings: fix.findings,
        steps: fix.steps,
        targetId: fix.targetId, canHeal: members.some((m) => m.canHeal), canPlay: false,
      });
    }
    const loop = fixes.length > 0 ? loopingWire(topology) : null;
    if (loop) {
      fixes.unshift({
        key: `loop:${loop.from.id}:${loop.to.id}`,
        title: `Requests loop back into ${loop.to.label}`,
        reason: `The wire from ${loop.from.label} to ${loop.to.label} sends requests back into a path they already passed through, so they circle until the hop limit drops them.`,
        findings: [],
        steps: [{ text: `Delete the wire from ${loop.from.label} to ${loop.to.label}.`, detail: "Use the button below, or click the wire on the canvas and press Delete." }],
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
        findings: [],
        steps: capacityFix(bottleneck, bottleneckStats).steps,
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
        findings: [],
        steps: [{ text: `Nothing to fix. To let more through, select ${name} and raise its limit.` }],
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

const NUMBER = /\d+(?:\.\d+)?/g;
/** Relative drift below this between two samples is noise, not a new answer. */
const STEADY_DRIFT = 0.1;

const textOf = (f: SolutionFix) => JSON.stringify([f.title, f.reason, f.findings, f.steps]);

/**
 * Keeps the previous card when the new sample only nudges its numbers
 * (34 vs 35 replicas), so the instructions do not flicker every second.
 * Only call it while the design is unchanged: a config edit can move a
 * "from" value by one, which must show at once.
 */
export function holdSteady(prev: SolutionsModel | null, next: SolutionsModel): SolutionsModel {
  if (!prev) return next;
  const before = new Map(prev.fixes.map((f) => [f.key, f]));
  const fixes = next.fixes.map((f) => {
    const p = before.get(f.key);
    if (!p) return f;
    const a = textOf(p), b = textOf(f);
    if (a.replace(NUMBER, "#") !== b.replace(NUMBER, "#")) return f;
    const x = (a.match(NUMBER) ?? []).map(Number), y = (b.match(NUMBER) ?? []).map(Number);
    const steady = x.every((v, i) => Math.abs(v - y[i]!) <= STEADY_DRIFT * Math.max(Math.abs(v), Math.abs(y[i]!)));
    return steady ? p : f;
  });
  return { ...next, fixes };
}
