"use client";

import { formatElapsed } from "../../vendor/sim/components/format";
import type { WorkloadNode, WorkloadProfile } from "../../lib/sim/workload";
import { useLiveFeed } from "./liveFeed";

/** Transport figures, subscribed to the live feed so Workspace does not re-render. */
export function LiveTransportMetrics({ workload, nodes }: { workload: WorkloadProfile; nodes: readonly WorkloadNode[] }) {
  const metrics = useLiveFeed().metrics;
  return (
    <div className="transport-metrics" role="status" aria-live="off" aria-label="Live simulation metrics">
      {workload.metrics.map((metric) => {
        const reading = metrics ? metric.read({ system: metrics, nodes, stats: metrics.nodes }) : null;
        return (
          <span key={metric.key} className="transport-metric" title={metric.title}>
            <span className="transport-label">{metric.label}</span>
            <strong className="code-value" data-alert={reading?.alert}>{reading ? <>{reading.value}{reading.unit ? <span className="transport-unit">{reading.unit}</span> : null}</> : "-"}</strong>
          </span>
        );
      })}
      <span className="transport-metric" title="Simulation elapsed time">
        <span className="transport-label">Time</span>
        <strong className="code-value">{metrics ? formatElapsed(metrics.timeMs / 1000) : "-"}</strong>
      </span>
    </div>
  );
}

export function LiveDockSummary({ nodeCount, edgeCount, detailed }: { nodeCount: number; edgeCount: number; detailed?: boolean }) {
  const metrics = useLiveFeed().metrics;
  const text = `${nodeCount} components · ${edgeCount} connections${metrics ? ` · p95 ${Math.round(metrics.p95)}ms${detailed ? ` · ${((1 - metrics.errorRate) * 100).toFixed(1)}% ok` : ""}` : ""}`;
  return <span className={detailed ? "bottom-dock-info code-value" : "code-value dock-pill-stats"} title={detailed ? text : undefined}>{text}</span>;
}

export function LiveRunLabel({ paused }: { paused: boolean }) {
  const metrics = useLiveFeed().metrics;
  if (paused) return <>Resume</>;
  return <>{metrics ? "Restart live run" : "Play live simulation"}</>;
}

export function LiveRunPanel({
  nodes,
  liveSpeed,
  onSelect,
}: {
  nodes: readonly { id: string; label: string; registryType: string }[];
  liveSpeed: number;
  onSelect: (id: string) => void;
}) {
  const metrics = useLiveFeed().metrics;
  if (!metrics) {
    return <p className="sim-live-status">Watch requests flow live: press play, drag Traffic up until queues form, then select a component and crash or slow it. The full-run button below measures exact percentiles on the server.</p>;
  }
  return (
    <>
      <div className="sim-stats" role="status">
        <div className="sim-stat"><span>Elapsed</span><strong className="code-value">{Math.round(metrics.timeMs / 1000)}s</strong></div>
        <div className="sim-stat"><span>Requests</span><strong className="code-value">{metrics.totalRequests.toLocaleString()}</strong></div>
        <div className="sim-stat"><span>Failed</span><strong className="code-value">{metrics.totalFailed.toLocaleString()}</strong></div>
        <div className="sim-stat"><span>Success</span><strong className="code-value">{((1 - metrics.errorRate) * 100).toFixed(1)}%</strong></div>
        <div className="sim-stat"><span>p95</span><strong className="code-value">{Math.round(metrics.p95)}ms</strong></div>
      </div>
      {metrics.achievedSpeed != null ? <p className="sim-live-status">Running at {metrics.achievedSpeed.toFixed(1)}× - this machine cannot sustain {liveSpeed}×</p> : null}
      <div className="sim-live-nodes">
        {nodes.filter((n) => n.registryType !== "client").map((n) => {
          const st = metrics.nodes[n.id];
          return (
            <div key={n.id} className="sim-live-node" data-hot={!!st && st.queued > 20 || undefined}>
              <span className="sim-live-node-label">
                <button type="button" className="sim-node-link" onClick={() => onSelect(n.id)}>{n.label}</button>
              </span>
              <span className="code-value">{st ? `${Math.round(st.throughput)}/s` : ""}</span>
              <span className="code-value">queue {st?.queued ?? 0}</span>
              <span className="code-value">in flight {st?.inFlight ?? 0}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}
