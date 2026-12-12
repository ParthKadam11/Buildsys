"use client";

/**
 * "What happened" dock panel: the run so far as dated lines (faults,
 * queues filling, failures starting, recoveries, the student's own
 * edits), hosted in the bottom dock's tab. Lines come from
 * `useWhatHappened`; this component is presentational only.
 */

import { History } from "lucide-react";
import { formatAt, type TimelineEvent } from "../../vendor/sim/learn/timeline";

/** Lines on show; the tracker keeps more behind the scroll. */
const SHOWN = 40;

export function WhatHappenedPanel({
  lines,
  dropped,
}: {
  readonly lines: readonly TimelineEvent[];
  readonly dropped: number;
}) {
  if (lines.length === 0) {
    return (
      <div className="bottom-empty">
        <History size={20} aria-hidden="true" />
        <p>Nothing to report yet. Run the simulation and break things - crashes, queues,
        and failures will be narrated here as they happen.</p>
      </div>
    );
  }
  const shown = lines.slice(-SHOWN);
  const earlier = lines.length - shown.length + dropped;
  return (
    <>
      {earlier > 0 ? (
        <p className="wh2-earlier">
          {earlier === 1 ? "1 earlier line" : `${earlier} earlier lines`} not shown
        </p>
      ) : null}
      <ol className="wh2-list" aria-label="What happened during the run">
        {shown.map((e) => (
          <li key={e.id} className="wh2-row" data-tone={e.tone}>
            <span className="wh2-at code-value">{formatAt(e.atMs)}</span>
            <span className="wh2-dot" aria-hidden="true" />
            <span className="wh2-text">{e.text}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Always-mounted announcer: newest attention line, read once per line. */
export function WhatHappenedStatus({
  announcement,
}: {
  readonly announcement: { readonly key: number; readonly text: string } | null;
}) {
  return (
    <div className="sr-only" role="status">
      {announcement ? <span key={announcement.key}>What happened: {announcement.text}</span> : null}
    </div>
  );
}
